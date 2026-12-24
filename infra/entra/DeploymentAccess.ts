import * as Apps from "@distilled.cloud/microsoft/graph/applications"
import * as Me from "@distilled.cloud/microsoft/graph/me"
import * as Principals from "@distilled.cloud/microsoft/graph/servicePrincipals"
import * as Retry from "@distilled.cloud/microsoft/Retry"
import { Resource } from "alchemy"
import { isResolved } from "alchemy/Diff"
import * as Provider from "alchemy/Provider"
import { Effect, Stream } from "effect"
import { audience } from "../Auth.ts"
import { SetupError } from "../Errors.ts"
import { graphId, replicate } from "./Application.ts"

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

const observe = Effect.fn("Entra.observeAccess")(function* (props: Access) {
  const { applicationId, principalId, clients } = props
  if (!principalId) return yield* new SetupError({ message: "Missing deployment service principal." })
  const subject = `${props.subject}:environment:${props.environment}`
  const credential = {
    applicationId, name: "throwback-actions", subject,
    issuer: "https://token.actions.githubusercontent.com", audiences: [audience],
  }
  // A predictable registration name is not proof of control. Never grant a role to
  // a service principal that a different owner or a static credential can operate.
  const me = yield* Me.getUser({ select: ["id"] })
  const appOwners = yield* Stream.runCollect(Apps.listOwners.items({ applicationId }))
  const spOwners = yield* Stream.runCollect(Principals.listOwners.items({ servicePrincipalId: principalId }))
  if (!me.id || [...appOwners, ...spOwners].some(owner => owner.id !== me.id)) {
    return yield* new SetupError({ message: "Review deployment owners before granting permissions." })
  }
  const credentials = yield* Stream.runCollect(Apps.listFederatedIdentityCredentials.items({ applicationId }))
  if (credentials.some(c => c.name !== credential.name || c.issuer !== credential.issuer ||
    c.subject !== subject || c.audiences?.length !== 1 || c.audiences[0] !== audience)) {
    return yield* new SetupError({ message: "Review conflicting deployment credentials in Entra." })
  }

  const graph = yield* Principals.getServicePrincipalByAppId({ appId: graphId })
  if (!graph.id) return yield* new SetupError({ message: "Cannot resolve the Microsoft Graph service principal." })
  const grants = yield* Stream.runCollect(Principals.listAppRoleAssignments.items({ servicePrincipalId: principalId }))
  if (grants.some(g => g.appRoleId !== ownedBy || g.resourceId !== graph.id)) {
    return yield* new SetupError({ message: "Unexpected application permissions on the deployment identity." })
  }
  const owned = yield* Stream.runCollect(Principals.listOwnedObjects.items({ servicePrincipalId: principalId }))
  const previous = new Set(owned.map(row => row.id))
  const owners: string[] = []
  for (const appId of clients) {
    const app = yield* Apps.getApplicationByAppId({ appId })
    if (!app.id || app.id === applicationId || app.signInAudience !== "PersonalMicrosoftAccount") {
      return yield* new SetupError({ message: "Expected separate personal-account clients." })
    }
    if (!previous.delete(app.id)) owners.push(app.id)
  }
  if (previous.size) return yield* new SetupError({ message: "Deployment owns other objects. Review in Entra." })
  return {
    subject, owners, credential: credentials.length ? undefined : credential,
    grant: grants.length ? undefined : {
      servicePrincipalId: graph.id, resourceId: graph.id, appRoleId: ownedBy, principalId,
    },
  }
}, effect => effect.pipe(Effect.retry(replicate)))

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
  delete: () => Effect.fail(new SetupError({ message: "Revoke deployment access manually in Entra." })),
})
