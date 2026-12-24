import * as Apps from "@distilled.cloud/microsoft/graph/applications"
import * as Principals from "@distilled.cloud/microsoft/graph/servicePrincipals"
import * as Retry from "@distilled.cloud/microsoft/Retry"
import { RemovalPolicy, Resource } from "alchemy"
import { isResolved } from "alchemy/Diff"
import * as Provider from "alchemy/Provider"
import { Effect, Schedule } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { SetupError } from "../credentials.ts"

export const graphId = "00000003-0000-0000-c000-000000000000"

export type Target = { appId: string } | { uniqueName: string }
export interface Registration {
  target: Target
  reservedIds?: string[]
  displayName: string
  access: Apps.ResourceAccess[]
  audience: "PersonalMicrosoftAccount" | "AzureADMyOrg"
}

interface Identity {
  appId: string
  objectId: string
  principalId: string | null
  // Only present on a fresh read. Reuse this observation during planning.
  patch?: Omit<Apps.UpdateApplicationRequest, "applicationId">
}

interface Application extends Resource<"Entra.Application", Registration, Identity> {}
const Application = Resource<Application>("Entra.Application")

export const application = (id: string, registration: Registration) =>
  Application(id, registration).pipe(RemovalPolicy.protect())

function manifest(props: Registration) {
  return {
    displayName: props.displayName,
    signInAudience: props.audience,
    isFallbackPublicClient: props.audience === "PersonalMicrosoftAccount",
    api: { requestedAccessTokenVersion: 2 },
    requiredResourceAccess: [{ resourceAppId: graphId, resourceAccess: props.access }],
  }
}

// PATCH replaces a whole collection. Never drop another API or an unrecognised grant.
function changes(props: Registration, live: Apps.GetApplicationResponse) {
  const desired = manifest(props)
  const patch: NonNullable<Identity["patch"]> = {}
  if (live.signInAudience !== props.audience) {
    return new SetupError({ message: `Unexpected account type for ${props.displayName}.` })
  }
  if (live.displayName !== desired.displayName) patch.displayName = desired.displayName
  if (live.isFallbackPublicClient !== desired.isFallbackPublicClient) patch.isFallbackPublicClient = desired.isFallbackPublicClient
  if (live.api?.requestedAccessTokenVersion !== 2) patch.api = desired.api
  const access = live.requiredResourceAccess ?? []
  const current = access.flatMap(resource => resource.resourceAccess ?? [])
  if (access.some(resource => resource.resourceAppId !== graphId) ||
    current.some(item => !props.access.some(grant => grant.id === item.id && grant.type === item.type))) {
    return new SetupError({ message: `Review unexpected permissions on ${props.displayName} before adopting it.` })
  }
  if (props.access.some(grant => !current.some(item => item.id === grant.id && item.type === grant.type))) {
    patch.requiredResourceAccess = desired.requiredResourceAccess
  }
  return patch
}

const readApp = (target: Target) => "appId" in target
  ? Apps.getApplicationByAppId(target)
  : Apps.getApplicationByUniqueName(target)

const observe = Effect.fn("Entra.observe")(function* (props: Registration, previous?: Identity, created = false) {
  const target = props.target
  const app = yield* (created ? readApp(target).pipe(Effect.retry(replicate))
    : readApp(target).pipe(Effect.catchTag("ResourceNotFound", () => Effect.undefined)))
  if (!app) {
    if (previous || "appId" in target) return yield* new SetupError({
      message: `Cannot find ${props.displayName} in this tenant. Check the tenant and client ID.`,
    })
    return
  }
  if (!app.id || !app.appId || (previous && previous.appId !== app.appId) ||
    ("appId" in target ? app.appId !== target.appId : !app.tags?.includes(target.uniqueName))) {
    return yield* new SetupError({ message: `Refusing to take over ${props.displayName}. Check its identity.` })
  }
  if (props.reservedIds?.includes(app.appId.toLowerCase())) {
    return yield* new SetupError({ message: "TV and MCP require separate registrations." })
  }
  const patch = changes(props, app)
  if (patch instanceof SetupError) return yield* patch
  const identity = { appId: app.appId, objectId: app.id, patch }
  // Entra rejects service principals for apps that only support personal Microsoft accounts.
  if (props.audience === "PersonalMicrosoftAccount") return { ...identity, principalId: null }

  const sp = yield* Principals.getServicePrincipalByAppId({ appId: app.appId }).pipe(
    Effect.catchTag("ResourceNotFound", () => Effect.undefined),
  )
  if (app.passwordCredentials?.length || app.keyCredentials?.length ||
    sp?.passwordCredentials?.length || sp?.keyCredentials?.length) {
    return yield* new SetupError({ message: "Unexpected deployment keys or passwords." })
  }
  if (!sp?.id && "appId" in target) {
    return yield* new SetupError({ message: `Missing service principal for ${props.displayName}.` })
  }
  return { ...identity, principalId: sp?.id ?? null }
})

// Graph replicates a new registration asynchronously. Only retry known, temporary misses.
export const replicate = {
  schedule: Schedule.exponential("300 millis"), times: 6,
  while: (e: { _tag: string }) => e._tag === "ResourceNotFound" || e._tag === "NoBackingApplicationObject",
}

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
      if ("appId" in news.target) return yield* new SetupError({ message: "Expected existing registration." })
      // Graph only sets the immutable uniqueName via an upsert. A lost response is recoverable by key.
      const { uniqueName } = news.target
      yield* Apps.updateApplicationByUniqueName({ uniqueName, tags: [uniqueName], ...manifest(news) }).pipe(
        Effect.updateService(HttpClient.HttpClient, HttpClient.mapRequest(
          HttpClientRequest.setHeader("Prefer", "create-if-missing"),
        )),
      )
      live = yield* observe(news, undefined, true)
      if (!live) return yield* new SetupError({ message: "Incomplete Entra response." })
    } else if (Object.keys(live.patch).length) {
      yield* Apps.updateApplication({ applicationId: live.objectId, ...live.patch })
    }
    const { appId, objectId } = live
    if (news.audience === "PersonalMicrosoftAccount") return { appId, objectId, principalId: null }
    const principalId = live.principalId ?? (yield* Principals.createServicePrincipal({ appId })
      .pipe(Retry.none, Effect.retry(replicate))).id
    if (!principalId) return yield* new SetupError({ message: "Incomplete Entra response." })
    return { appId, objectId, principalId }
  }),
  delete: () => Effect.fail(new SetupError({ message: "Deleting a registration requires manual review." })),
})
