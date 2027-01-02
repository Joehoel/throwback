import {
  createFederatedIdentityCredentials,
  createRefOwners,
  getApplicationByAppId,
  listFederatedIdentityCredentials,
  listOwners as listApplicationOwners,
} from "@distilled.cloud/microsoft/graph/applications"
import { getUser } from "@distilled.cloud/microsoft/graph/me"
import {
  createAppRoleAssignedTo,
  getServicePrincipalByAppId,
  listAppRoleAssignments,
  listOwnedObjects,
  listOwners as listPrincipalOwners,
} from "@distilled.cloud/microsoft/graph/servicePrincipals"
import { none as noRetry } from "@distilled.cloud/microsoft/Retry"
import { retryMissing } from "@throwback/entra/application"
import { UnsafeDeployment } from "@throwback/entra/errors"
import { Graph } from "@throwback/entra/graph"
import { ClientId, ObjectId } from "@throwback/entra/ids"
import { Resource } from "alchemy"
import { isResolved } from "alchemy/Diff"
import { succeed as provideResource } from "alchemy/Provider"
import { Array, Effect, Option, Record, Result, Schema, Stream } from "effect"

import { audience } from "../auth.ts"

interface Access {
  applicationId: ObjectId
  environment: string
  principalId: ObjectId | null
  subject: string
  tv: ClientId
}

type DeploymentAccess = Resource<"Entra.DeploymentAccess", Access, { subject: string }>

export const DeploymentAccess = Resource<DeploymentAccess>("Entra.DeploymentAccess")

type Target = Access & { principalId: ObjectId }

const collectWithRetry = <A, E extends { _tag: string }, R>(items: Stream.Stream<A, E, R>) =>
  Stream.runCollect(items).pipe(retryMissing)

const read = ({ applicationId, principalId, tv }: Target) => {
  const principal = { servicePrincipalId: principalId }

  return Effect.all(
    {
      app: getApplicationByAppId({ appId: tv }).pipe(retryMissing),
      appOwners: collectWithRetry(listApplicationOwners.items({ applicationId })),
      credentials: collectWithRetry(listFederatedIdentityCredentials.items({ applicationId })),
      grants: collectWithRetry(listAppRoleAssignments.items(principal)),
      graph: getServicePrincipalByAppId({ appId: Graph.appId }),
      me: getUser({ select: ["id"] }),
      owned: collectWithRetry(listOwnedObjects.items(principal)),
      spOwners: collectWithRetry(listPrincipalOwners.items(principal)),
    },
    { concurrency: 3 },
  )
}

const personal = Schema.Struct({
  appId: ClientId,
  id: ObjectId,
  signInAudience: Schema.Literal("PersonalMicrosoftAccount"),
})

const readClient = Schema.decodeUnknownOption(personal)
const unsafe = (message: string) => Result.fail(UnsafeDeployment.make({ message }))

const matchesFields =
  <K extends string>(expected: Record<K, unknown>) =>
  (actual: Partial<Record<K, unknown>>) =>
    Record.isSubrecord<string, unknown>(expected, actual)

function changes(props: Target, live: Effect.Success<ReturnType<typeof read>>) {
  const { applicationId, principalId } = props
  const { app, appOwners, credentials, grants, graph, me, owned, spOwners } = live

  const owners = [...appOwners, ...spOwners]

  if (!Schema.is(ObjectId)(me.id) || !Array.every(owners, matchesFields({ id: me.id }))) {
    return unsafe("Review deployment owners before granting permissions.")
  }

  const subject = `${props.subject}:environment:${props.environment}`

  const credential = {
    audiences: [audience],
    issuer: "https://token.actions.githubusercontent.com",
    name: "throwback-actions",
    subject,
  }

  if (credentials.length > 1 || !Array.every(credentials, matchesFields(credential))) {
    return unsafe("Review conflicting deployment credentials in Entra.")
  }

  if (!Schema.is(ObjectId)(graph.id)) {
    return unsafe("Cannot resolve the Microsoft Graph service principal.")
  }

  const grant = { appRoleId: Graph.applicationReadWriteOwnedBy.id, principalId, resourceId: graph.id }

  if (!Array.every(grants, matchesFields(grant))) {
    return unsafe("Unexpected application permissions on the deployment identity.")
  }

  const client = readClient(app)

  if (Option.isNone(client) || client.value.id === applicationId || client.value.appId !== props.tv) {
    return unsafe("Expected a separate personal-account TV client.")
  }

  const tvId = client.value.id

  if (Array.some(owned, (row) => row.id !== tvId)) {
    return unsafe("Deployment owns other objects. Review in Entra.")
  }

  return Result.succeed({
    credential: credentials.length === 0 ? { applicationId, ...credential } : undefined,
    grant: grants.length === 0 ? { ...grant, servicePrincipalId: graph.id } : undefined,
    owner: owned.length === 0 ? tvId : undefined,
    subject,
  })
}

const observe = Effect.fn("Entra.observeAccess")(function* (props: Access) {
  const { principalId } = props

  if (principalId === null) {
    return yield* UnsafeDeployment.make({ message: "Missing deployment service principal." })
  }

  const target = { ...props, principalId }
  const live = yield* read(target)

  return yield* Effect.fromResult(changes(target, live))
})

/** @stability unstable */
export const accessProvider = provideResource(DeploymentAccess, {
  delete: () =>
    Effect.fail(UnsafeDeployment.make({ message: "Revoke deployment access manually in Entra." })),
  diff: Effect.fn(function* ({ news }) {
    if (!isResolved(news)) {
      return
    }

    const live = yield* observe(news)

    return live.grant !== undefined || live.credential !== undefined || live.owner !== undefined
      ? { action: "update" as const }
      : { action: "noop" as const }
  }),
  read: Effect.fn(function* ({ olds }) {
    const live = yield* observe(olds)

    if (live.credential === undefined) {
      return { subject: live.subject }
    }
  }),
  reconcile: Effect.fn(function* ({ news }) {
    const live = yield* observe(news)

    if (live.owner !== undefined) {
      const odataId = `${Graph.apiBaseUrl}/directoryObjects/${news.principalId}`

      yield* createRefOwners({ applicationId: live.owner, odataId }).pipe(noRetry)
    }

    if (live.grant !== undefined) {
      yield* createAppRoleAssignedTo(live.grant).pipe(noRetry)
    }

    if (live.credential !== undefined) {
      yield* createFederatedIdentityCredentials(live.credential).pipe(noRetry)
    }

    return { subject: live.subject }
  }),
})
