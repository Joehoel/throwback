import * as Apps from "@distilled.cloud/microsoft/graph/applications"
import * as Principals from "@distilled.cloud/microsoft/graph/servicePrincipals"
import * as Retry from "@distilled.cloud/microsoft/Retry"
import { RemovalPolicy, Resource } from "alchemy"
import { isResolved } from "alchemy/Diff"
import * as Provider from "alchemy/Provider"
import { Effect, Schedule, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { ClientId, ObjectId } from "../Clients.ts"
import { RegistrationConflict, RegistrationMissing, UnsafeDeployment } from "../Errors.ts"
import { changes, manifest, type Patch, type Registration, type Target } from "./Manifest.ts"

interface Identity {
  appId: ClientId
  objectId: ObjectId
  principalId: ObjectId | null
  // Only present on a fresh read. Reuse this observation during planning.
  patch?: Patch
}

interface Application extends Resource<"Entra.Application", Registration, Identity> {}
const Application = Resource<Application>("Entra.Application")

export const application = (id: string, registration: Registration) =>
  Application(id, registration).pipe(RemovalPolicy.protect())

const readIdentity = Schema.decodeUnknownEffect(Schema.Struct({ appId: ClientId, id: ObjectId }))
const principalId = Schema.decodeUnknownEffect(ObjectId)

const readApp = (target: Target) => "appId" in target
  ? Apps.getApplicationByAppId(target)
  : Apps.getApplicationByUniqueName(target)

const observe = Effect.fn("Entra.observe")(function* (props: Registration, previous?: Identity, created = false) {
  const target = props.target
  const app = yield* (created ? readApp(target).pipe(retryMissing)
    : readApp(target).pipe(Effect.catchTag("ResourceNotFound", () => Effect.undefined)))
  if (!app) {
    if (previous || "appId" in target) return yield* new RegistrationMissing({ app: props.displayName })
    return
  }
  const { appId, id: objectId } = yield* readIdentity(app)
  if ((previous && (previous.appId !== appId || previous.objectId !== objectId)) ||
    ("appId" in target ? appId !== target.appId : !app.tags?.includes(target.uniqueName))) {
    return yield* new RegistrationConflict({ app: props.displayName, reason: "identity" })
  }
  if (props.reservedIds?.includes(appId)) {
    return yield* new RegistrationConflict({ app: props.displayName, reason: "reserved" })
  }
  const patch = yield* Effect.fromResult(changes(props, app))
  const identity = { appId, objectId, patch }
  // Entra rejects service principals for apps that only support personal Microsoft accounts.
  if (props.audience === "PersonalMicrosoftAccount") return { ...identity, principalId: null }

  const sp = yield* Principals.getServicePrincipalByAppId({ appId }).pipe(
    Effect.catchTag("ResourceNotFound", () => Effect.undefined),
  )
  if (app.passwordCredentials?.length || app.keyCredentials?.length ||
    sp?.passwordCredentials?.length || sp?.keyCredentials?.length) {
    return yield* new UnsafeDeployment({ message: "Unexpected deployment keys or passwords." })
  }
  if (!sp?.id && "appId" in target) {
    return yield* new UnsafeDeployment({ message: `Missing service principal for ${props.displayName}.` })
  }
  return { ...identity, principalId: sp ? yield* principalId(sp.id) : null }
})

// Graph replicates a new registration asynchronously. Only retry known, temporary misses.
export const retryMissing = <A, E extends { _tag: string }, R>(effect: Effect.Effect<A, E, R>) => Effect.retry(effect, {
  schedule: Schedule.exponential("300 millis"), times: 6,
  while: e => e._tag === "ResourceNotFound" || e._tag === "NoBackingApplicationObject",
})

const createPrincipal = (appId: ClientId) => Principals.createServicePrincipal({ appId }).pipe(
  Retry.none,
  retryMissing,
  Effect.flatMap(sp => principalId(sp.id)),
)

export const applicationProvider = Provider.succeed(Application, {
  stables: ["appId", "objectId"],
  read: ({ olds, output }) => observe(olds, output),
  diff: Effect.fn(function* ({ news, output }) {
    if (!isResolved(news)) return
    const live = output?.patch ? output : yield* observe(news, output)
    if (!live?.patch) return
    const fields = Object.keys(live.patch)
    if (news.audience === "AzureADMyOrg" && (!live.principalId || live.principalId !== output?.principalId)) {
      fields.push("servicePrincipal")
    }
    if (fields.length) yield* Effect.logInfo(`${news.displayName} · ${fields.join(", ")}`)
    return fields.length ? { action: "update" as const } : { action: "noop" as const }
  }),
  reconcile: Effect.fn(function* ({ news, output }) {
    let live = yield* observe(news, output)
    if (!live) {
      if ("appId" in news.target) return yield* new UnsafeDeployment({ message: "Expected existing registration." })
      // Graph only sets the immutable uniqueName via an upsert. A lost response is recoverable by key.
      const { uniqueName } = news.target
      yield* Apps.updateApplicationByUniqueName({ uniqueName, tags: [uniqueName], ...manifest(news) }).pipe(
        Effect.updateService(HttpClient.HttpClient, HttpClient.mapRequest(
          HttpClientRequest.setHeader("Prefer", "create-if-missing"),
        )),
      )
      live = yield* observe(news, undefined, true)
      if (!live) return yield* new UnsafeDeployment({ message: "Incomplete Entra response." })
    } else if (Object.keys(live.patch).length) {
      yield* Apps.updateApplication({ applicationId: live.objectId, ...live.patch })
    }
    const { appId, objectId } = live
    if (news.audience === "PersonalMicrosoftAccount") return { appId, objectId, principalId: null }
    const id = live.principalId ?? (yield* createPrincipal(appId))
    return { appId, objectId, principalId: id }
  }),
  delete: () => Effect.fail(new UnsafeDeployment({ message: "Deleting a registration requires manual review." })),
})
