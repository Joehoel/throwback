import * as Apps from "@distilled.cloud/microsoft/graph/applications"
import * as Me from "@distilled.cloud/microsoft/graph/me"
import * as Principals from "@distilled.cloud/microsoft/graph/servicePrincipals"
import * as Retry from "@distilled.cloud/microsoft/Retry"
import { Resource } from "alchemy"
import { isResolved } from "alchemy/Diff"
import * as Provider from "alchemy/Provider"
import { Effect, Result, Schema, Stream } from "effect"
import { audience } from "../Auth.ts"
import { ObjectId } from "../Clients.ts"
import { UnsafeDeployment } from "../Errors.ts"
import { graphId } from "./Manifest.ts"
import { retryMissing } from "./Application.ts"

// Application.ReadWrite.OwnedBy. Only the interactive administrator may grant it.
export const ownedBy = "18a4783c-866b-4cc7-a460-3d5e5662c884"

interface Access {
  applicationId: string
  principalId: string | null
  clients: string[]
  subject: string
  environment: string
}

interface DeploymentAccess extends Resource<"Entra.DeploymentAccess", Access, { subject: string }> {}
export const DeploymentAccess = Resource<DeploymentAccess>("Entra.DeploymentAccess")

const read = (applicationId: string, principalId: string, clients: string[]) => {
  const principal = { servicePrincipalId: principalId }
  return Effect.all({
    me: Me.getUser({ select: ["id"] }),
    appOwners: Stream.runCollect(Apps.listOwners.items({ applicationId })).pipe(retryMissing),
    spOwners: Stream.runCollect(Principals.listOwners.items(principal)).pipe(retryMissing),
    credentials: Stream.runCollect(Apps.listFederatedIdentityCredentials.items({ applicationId })).pipe(retryMissing),
    graph: Principals.getServicePrincipalByAppId({ appId: graphId }),
    grants: Stream.runCollect(Principals.listAppRoleAssignments.items(principal)).pipe(retryMissing),
    owned: Stream.runCollect(Principals.listOwnedObjects.items(principal)).pipe(retryMissing),
    apps: Effect.forEach(clients, appId => Apps.getApplicationByAppId({ appId }).pipe(retryMissing)),
  }, { concurrency: 3 })
}

const clientObjects = Schema.is(Schema.Tuple([ObjectId, ObjectId]))
const unsafe = (message: string) => Result.fail(new UnsafeDeployment({ message }))

// A predictable registration name is not proof of control. Validate the entire grant before writing.
function changes(props: Access, principalId: string, live: Effect.Success<ReturnType<typeof read>>) {
  const { me, appOwners, spOwners, credentials, graph, grants, owned, apps } = live
  if (!me.id || [...appOwners, ...spOwners].some(owner => owner.id !== me.id)) {
    return unsafe("Review deployment owners before granting permissions.")
  }
  const subject = `${props.subject}:environment:${props.environment}`
  const credential = {
    applicationId: props.applicationId, name: "throwback-actions", subject,
    issuer: "https://token.actions.githubusercontent.com", audiences: [audience],
  }
  if (credentials.length > 1 || credentials.some(c => c.name !== credential.name || c.issuer !== credential.issuer ||
    c.subject !== subject || c.audiences?.length !== 1 || c.audiences[0] !== audience)) {
    return unsafe("Review conflicting deployment credentials in Entra.")
  }
  if (!graph.id) return unsafe("Cannot resolve the Microsoft Graph service principal.")
  if (grants.some(g => g.appRoleId !== ownedBy || g.resourceId !== graph.id || g.principalId !== principalId)) {
    return unsafe("Unexpected application permissions on the deployment identity.")
  }
  const clients: unknown = apps.map(app => app.id)
  if (!clientObjects(clients) || clients[0] === clients[1] || clients.some(id => id === props.applicationId) ||
    apps.some((app, index) => app.appId !== props.clients[index] || app.signInAudience !== "PersonalMicrosoftAccount")) {
    return unsafe("Expected separate personal-account clients.")
  }
  if (owned.some(row => !clients.some(id => id === row.id))) {
    return unsafe("Deployment owns other objects. Review in Entra.")
  }
  return Result.succeed({
    subject,
    owners: clients.filter(id => !owned.some(row => row.id === id)),
    credential: credentials.length ? undefined : credential,
    grant: grants.length ? undefined : {
      servicePrincipalId: graph.id, resourceId: graph.id, appRoleId: ownedBy, principalId,
    },
  })
}

const observe = Effect.fn("Entra.observeAccess")(function* (props: Access) {
  const { applicationId, principalId, clients } = props
  if (!principalId) return yield* new UnsafeDeployment({ message: "Missing deployment service principal." })
  const live = yield* read(applicationId, principalId, clients)
  return yield* Effect.fromResult(changes(props, principalId, live))
})

export const accessProvider = Provider.succeed(DeploymentAccess, {
  read: Effect.fn(function* ({ olds }) {
    const live = yield* observe(olds)
    if (!live.credential) return { subject: live.subject }
  }),
  diff: Effect.fn(function* ({ news }) {
    if (!isResolved(news)) return
    const live = yield* observe(news)
    return live.grant || live.credential || live.owners.length
      ? { action: "update" as const } : { action: "noop" as const }
  }),
  reconcile: Effect.fn(function* ({ news }) {
    const live = yield* observe(news)
    const odataId = `https://graph.microsoft.com/v1.0/directoryObjects/${news.principalId}`
    for (const applicationId of live.owners) {
      yield* Apps.createRefOwners({ applicationId, odataId }).pipe(Retry.none)
    }
    if (live.grant) yield* Principals.createAppRoleAssignedTo(live.grant).pipe(Retry.none)
    if (live.credential) yield* Apps.createFederatedIdentityCredentials(live.credential).pipe(Retry.none)
    return { subject: live.subject }
  }),
  delete: () => Effect.fail(new UnsafeDeployment({ message: "Revoke deployment access manually in Entra." })),
})
