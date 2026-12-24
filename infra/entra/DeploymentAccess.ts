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
import { Array, Effect, Option, Result, Schema, Stream } from "effect"

import { audience } from "../Auth.ts"
import { ClientId, ObjectId } from "../Clients.ts"
import { UnsafeDeployment } from "../Errors.ts"
import { retryMissing } from "./Application.ts"
import { graphId } from "./Manifest.ts"

// Application.ReadWrite.OwnedBy. Only the interactive administrator may grant it.
export const ownedBy = "18a4783c-866b-4cc7-a460-3d5e5662c884"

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

const read = ({ applicationId, clients, principalId }: Target) => {
  const principal = { servicePrincipalId: principalId }
  return Effect.all(
    {
      appOwners: Stream.runCollect(listApplicationOwners.items({ applicationId })).pipe(retryMissing),
      apps: Effect.forEach(clients, (appId) => getApplicationByAppId({ appId }).pipe(retryMissing), {
        concurrency: 1,
      }),
      credentials: Stream.runCollect(listFederatedIdentityCredentials.items({ applicationId })).pipe(
        retryMissing,
      ),
      grants: Stream.runCollect(listAppRoleAssignments.items(principal)).pipe(retryMissing),
      graph: getServicePrincipalByAppId({ appId: graphId }),
      me: getUser({ select: ["id"] }),
      owned: Stream.runCollect(listOwnedObjects.items(principal)).pipe(retryMissing),
      spOwners: Stream.runCollect(listPrincipalOwners.items(principal)).pipe(retryMissing),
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

// A predictable registration name is not proof of control. Validate the entire grant before writing.
function changes(props: Target, live: Effect.Success<ReturnType<typeof read>>) {
  const { principalId } = props
  const { appOwners, apps, credentials, grants, graph, me, owned, spOwners } = live
  if (!Schema.is(ObjectId)(me.id) || Array.some([...appOwners, ...spOwners], (owner) => owner.id !== me.id)) {
    return unsafe("Review deployment owners before granting permissions.")
  }
  const subject = `${props.subject}:environment:${props.environment}`
  const credential = {
    applicationId: props.applicationId,
    audiences: [audience],
    issuer: "https://token.actions.githubusercontent.com",
    name: "throwback-actions",
    subject,
  }
  if (
    credentials.length > 1 ||
    Array.some(
      credentials,
      (c) =>
        c.name !== credential.name ||
        c.issuer !== credential.issuer ||
        c.subject !== subject ||
        c.audiences?.length !== 1 ||
        c.audiences[0] !== audience,
    )
  ) {
    return unsafe("Review conflicting deployment credentials in Entra.")
  }
  if (!Schema.is(ObjectId)(graph.id)) {
    return unsafe("Cannot resolve the Microsoft Graph service principal.")
  }
  if (
    Array.some(
      grants,
      (g) => g.appRoleId !== ownedBy || g.resourceId !== graph.id || g.principalId !== principalId,
    )
  ) {
    return unsafe("Unexpected application permissions on the deployment identity.")
  }
  const pair = Option.getOrUndefined(clientPair(apps))
  if (
    pair === undefined ||
    pair[0].id === pair[1].id ||
    !Array.every(pair, (app, index) => app.id !== props.applicationId && app.appId === props.clients[index])
  ) {
    return unsafe("Expected separate personal-account clients.")
  }
  const clients = Array.map(pair, (app) => app.id)
  if (Array.some(owned, (row) => !Array.some(clients, (id) => id === row.id))) {
    return unsafe("Deployment owns other objects. Review in Entra.")
  }
  return Result.succeed({
    credential: credentials.length > 0 ? undefined : credential,
    grant:
      grants.length > 0
        ? undefined
        : {
            appRoleId: ownedBy,
            principalId,
            resourceId: graph.id,
            servicePrincipalId: graph.id,
          },
    owners: Array.filter(clients, (id) => !Array.some(owned, (row) => row.id === id)),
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

/** @internal */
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
    const odataId = `https://graph.microsoft.com/v1.0/directoryObjects/${news.principalId}`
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
