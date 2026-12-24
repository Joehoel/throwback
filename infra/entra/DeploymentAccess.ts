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
import { Resource } from "alchemy"
import { isResolved } from "alchemy/Diff"
import { succeed as provideResource } from "alchemy/Provider"
import { Array, Effect, Option, Record, Result, Schema, Stream } from "effect"

import { audience } from "../Auth.ts"
import { UnsafeDeployment } from "../Errors.ts"
import { retryMissing } from "./Application.ts"
import { Graph } from "./Graph.ts"
import { ClientId, ObjectId } from "./Ids.ts"

interface Access {
  applicationId: ObjectId
  clients: Array<ClientId>
  environment: string
  principalId: ObjectId | null
  subject: string
}

type DeploymentAccess = Resource<"Entra.DeploymentAccess", Access, { subject: string }>

export const DeploymentAccess = Resource<DeploymentAccess>("Entra.DeploymentAccess")

type Target = Access & { principalId: ObjectId }

const collectWithRetry = <A, E extends { _tag: string }, R>(items: Stream.Stream<A, E, R>) =>
  Stream.runCollect(items).pipe(retryMissing)

const read = ({ applicationId, clients, principalId }: Target) => {
  const principal = { servicePrincipalId: principalId }

  return Effect.all(
    {
      appOwners: collectWithRetry(listApplicationOwners.items({ applicationId })),
      apps: Effect.forEach(clients, (appId) => getApplicationByAppId({ appId }).pipe(retryMissing), {
        concurrency: 1,
      }),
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

const clientPair = Schema.decodeUnknownOption(Schema.Tuple([personal, personal]))
const unsafe = (message: string) => Result.fail(UnsafeDeployment.make({ message }))

const matchesFields =
  <K extends string>(expected: Record<K, unknown>) =>
  (actual: Partial<Record<K, unknown>>) =>
    Record.isSubrecord<string, unknown>(expected, actual)

function changes(props: Target, live: Effect.Success<ReturnType<typeof read>>) {
  const { applicationId, principalId } = props
  const { appOwners, apps, credentials, grants, graph, me, owned, spOwners } = live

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

  const pair = clientPair(apps).pipe(
    Option.filter(([tv, mcp]) => tv.id !== mcp.id),
    Option.filter((clients) =>
      Array.every(clients, (app, index) => app.id !== applicationId && app.appId === props.clients[index]),
    ),
  )

  if (Option.isNone(pair)) {
    return unsafe("Expected separate personal-account clients.")
  }

  const clientIds = Array.map(pair.value, (app) => app.id)
  const ownedIds = Array.map(owned, (row) => row.id)

  if (Array.difference(ownedIds, clientIds).length > 0) {
    return unsafe("Deployment owns other objects. Review in Entra.")
  }

  return Result.succeed({
    credential: credentials.length === 0 ? { applicationId, ...credential } : undefined,
    grant: grants.length === 0 ? { ...grant, servicePrincipalId: graph.id } : undefined,
    owners: Array.filter(clientIds, (id) => !ownedIds.includes(id)),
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

    return live.grant !== undefined || live.credential !== undefined || live.owners.length > 0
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
    const odataId = `${Graph.apiBaseUrl}/directoryObjects/${news.principalId}`

    for (const applicationId of live.owners) {
      yield* createRefOwners({ applicationId, odataId }).pipe(noRetry)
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
