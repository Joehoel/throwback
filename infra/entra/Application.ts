import {
  getApplicationByAppId,
  getApplicationByUniqueName,
  updateApplication,
  updateApplicationByUniqueName,
} from "@distilled.cloud/microsoft/graph/applications"
import {
  createServicePrincipal,
  getServicePrincipalByAppId,
} from "@distilled.cloud/microsoft/graph/servicePrincipals"
import { none as noRetry } from "@distilled.cloud/microsoft/Retry"
import { Resource } from "alchemy"
import { isResolved } from "alchemy/Diff"
import { succeed as provideResource } from "alchemy/Provider"
import { Array, Effect, Record, Schedule, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"

import { ClientId, ObjectId } from "../Clients.ts"
import { RegistrationConflict, RegistrationMissing, UnsafeDeployment } from "../Errors.ts"
import { changes, manifest, type Patch, type Registration, type Target } from "./Manifest.ts"

interface Identity {
  appId: ClientId
  objectId: ObjectId
  // Only present on a fresh read. Reuse this observation during planning.
  patch?: Patch
  principalId: ObjectId | null
}

type Application = Resource<"Entra.Application", Registration, Identity>
export const Application = Resource<Application>("Entra.Application")

const readIdentity = Schema.decodeUnknownEffect(Schema.Struct({ appId: ClientId, id: ObjectId }))
const principalId = Schema.decodeUnknownEffect(ObjectId)

const readApp = (target: Target) =>
  "appId" in target ? getApplicationByAppId(target) : getApplicationByUniqueName(target)

const observe = Effect.fn("Entra.observe")(function* (
  props: Registration,
  previous?: Identity,
  created: boolean = false,
) {
  const target = props.target
  const app = yield* created
    ? readApp(target).pipe(retryMissing)
    : readApp(target).pipe(Effect.catchTag("ResourceNotFound", () => Effect.undefined))
  if (app === undefined) {
    if (previous !== undefined || "appId" in target) {
      return yield* RegistrationMissing.make({ app: props.displayName })
    }
    return
  }
  const { appId, id: objectId } = yield* readIdentity(app)
  if (
    (previous !== undefined && (previous.appId !== appId || previous.objectId !== objectId)) ||
    ("appId" in target ? appId !== target.appId : app.tags?.includes(target.uniqueName) !== true)
  ) {
    return yield* RegistrationConflict.make({ app: props.displayName, reason: "identity" })
  }
  if (props.reservedIds?.includes(appId) === true) {
    return yield* RegistrationConflict.make({ app: props.displayName, reason: "reserved" })
  }
  const patch = yield* Effect.fromResult(changes(props)(app))
  const identity = { appId, objectId, patch }
  // Entra rejects service principals for apps that only support personal Microsoft accounts.
  if (props.audience === "PersonalMicrosoftAccount") {
    return { ...identity, principalId: null }
  }

  const sp = yield* getServicePrincipalByAppId({ appId }).pipe(
    Effect.catchTag("ResourceNotFound", () => Effect.undefined),
  )
  if (
    Array.some(
      [app, sp],
      (row) => (row?.passwordCredentials?.length ?? 0) > 0 || (row?.keyCredentials?.length ?? 0) > 0,
    )
  ) {
    return yield* UnsafeDeployment.make({ message: "Unexpected deployment keys or passwords." })
  }
  if (sp?.id === undefined && "appId" in target) {
    return yield* UnsafeDeployment.make({ message: `Missing service principal for ${props.displayName}.` })
  }
  return { ...identity, principalId: sp !== undefined ? yield* principalId(sp.id) : null }
})

// Graph replicates a new registration asynchronously. Only retry known, temporary misses.
export const retryMissing = <A, E extends { _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.retry(effect, {
    schedule: Schedule.exponential("300 millis"),
    times: 6,
    while: (e) => e._tag === "ResourceNotFound" || e._tag === "NoBackingApplicationObject",
  })

const createPrincipal = (appId: ClientId) =>
  createServicePrincipal({ appId }).pipe(
    noRetry,
    retryMissing,
    Effect.flatMap((sp) => principalId(sp.id)),
  )

/** @internal */
export const applicationProvider = provideResource(Application, {
  delete: () =>
    Effect.fail(UnsafeDeployment.make({ message: "Deleting a registration requires manual review." })),
  diff: Effect.fn(function* ({ news, output }) {
    if (!isResolved(news)) {
      return
    }
    const live = output?.patch !== undefined ? output : yield* observe(news, output)
    if (live?.patch === undefined) {
      return
    }
    const fields = Record.keys<string, Patch[keyof Patch]>(live.patch)
    if (
      news.audience === "AzureADMyOrg" &&
      (live.principalId === null || live.principalId !== output?.principalId)
    ) {
      fields.push("servicePrincipal")
    }
    if (fields.length > 0) {
      yield* Effect.logInfo(`${news.displayName} · ${Array.join(fields, ", ")}`)
    }
    return fields.length > 0 ? { action: "update" as const } : { action: "noop" as const }
  }),
  read: ({ olds, output }) => observe(olds, output),
  reconcile: Effect.fn(function* ({ news, output }) {
    let live = yield* observe(news, output)
    if (live === undefined) {
      if ("appId" in news.target) {
        return yield* UnsafeDeployment.make({ message: "Expected existing registration." })
      }
      // Graph only sets the immutable uniqueName via an upsert. A lost response is recoverable by key.
      const { uniqueName } = news.target
      yield* updateApplicationByUniqueName({ tags: [uniqueName], uniqueName, ...manifest(news) }).pipe(
        Effect.updateService(
          HttpClient.HttpClient,
          HttpClient.mapRequest(HttpClientRequest.setHeader("Prefer", "create-if-missing")),
        ),
      )
      live = yield* observe(news, undefined, true)
      if (live === undefined) {
        return yield* UnsafeDeployment.make({ message: "Incomplete Entra response." })
      }
    } else if (!Record.isEmptyReadonlyRecord<string, Patch[keyof Patch]>(live.patch)) {
      yield* updateApplication({ applicationId: live.objectId, ...live.patch })
    }
    const { appId, objectId } = live
    if (news.audience === "PersonalMicrosoftAccount") {
      return { appId, objectId, principalId: null }
    }
    const id = live.principalId ?? (yield* createPrincipal(appId))
    return { appId, objectId, principalId: id }
  }),
  stables: ["appId", "objectId"],
})
