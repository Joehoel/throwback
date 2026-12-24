import {
  type GetApplicationResponse,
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
import { Array, Effect, Predicate, Schedule, Schema, Struct } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"

import { RegistrationConflict, RegistrationMissing, UnsafeDeployment } from "../Errors.ts"
import { ClientId, ObjectId } from "./Ids.ts"
import { changes, manifest, type Patch, type Registration, type Target } from "./Manifest.ts"

interface Identity {
  appId: ClientId
  objectId: ObjectId

  patch?: Patch
  principalId: ObjectId | null
}

type Application = Resource<"Entra.Application", Registration, Identity>

export const Application = Resource<Application>("Entra.Application")

const readIdentity = Schema.decodeUnknownEffect(Schema.Struct({ appId: ClientId, id: ObjectId }))
const principalId = Schema.decodeUnknownEffect(ObjectId)

const readApp = (target: Target) =>
  "appId" in target ? getApplicationByAppId(target) : getApplicationByUniqueName(target)

const inspect = Effect.fn("Entra.inspect")(function* (
  props: Registration,
  app: GetApplicationResponse,
  previous?: Identity,
) {
  const { target } = props
  const { appId, id: objectId } = yield* readIdentity(app)

  const matchesPrevious =
    previous === undefined || (previous.appId === appId && previous.objectId === objectId)

  const matchesTarget =
    "appId" in target ? appId === target.appId : (app.tags ?? []).includes(target.uniqueName)

  if (!matchesPrevious || !matchesTarget) {
    return yield* RegistrationConflict.make({ app: props.displayName, reason: "identity" })
  }

  if (props.reservedIds?.includes(appId) === true) {
    return yield* RegistrationConflict.make({ app: props.displayName, reason: "reserved" })
  }

  const patch = yield* Effect.fromResult(changes(props)(app))
  const identity = { appId, objectId, patch }

  if (props.audience === "PersonalMicrosoftAccount") {
    return { ...identity, principalId: null }
  }

  const sp = yield* getServicePrincipalByAppId({ appId }).pipe(
    Effect.catchTag("ResourceNotFound", () => Effect.undefined),
  )

  const hasCredentials = Array.some(
    [app, sp],
    (row) => (row?.passwordCredentials?.length ?? 0) > 0 || (row?.keyCredentials?.length ?? 0) > 0,
  )

  if (hasCredentials) {
    return yield* UnsafeDeployment.make({ message: "Unexpected deployment keys or passwords." })
  }

  if (sp?.id === undefined && "appId" in target) {
    return yield* UnsafeDeployment.make({ message: `Missing service principal for ${props.displayName}.` })
  }

  return { ...identity, principalId: sp !== undefined ? yield* principalId(sp.id) : null }
})

const observe = Effect.fn("Entra.observe")(function* (props: Registration, previous?: Identity) {
  const app = yield* readApp(props.target).pipe(Effect.catchTag("ResourceNotFound", () => Effect.undefined))

  if (app !== undefined) {
    return yield* inspect(props, app, previous)
  }

  if (previous !== undefined || "appId" in props.target) {
    return yield* RegistrationMissing.make({ app: props.displayName })
  }
})

const isReplicationDelay = Predicate.or(
  Predicate.isTagged("ResourceNotFound"),
  Predicate.isTagged("NoBackingApplicationObject"),
)

export const retryMissing = <A, E extends { _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.retry(effect, {
    schedule: Schedule.exponential("300 millis"),
    times: 6,
    while: isReplicationDelay,
  })

const createPrincipal = (appId: ClientId) =>
  createServicePrincipal({ appId }).pipe(
    noRetry,
    retryMissing,
    Effect.flatMap((sp) => principalId(sp.id)),
  )

/** @stability unstable */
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

    const fields: Array<keyof Patch | "servicePrincipal"> = Struct.keys(live.patch)

    const principalMissingOrChanged = live.principalId === null || live.principalId !== output?.principalId

    if (news.audience === "AzureADMyOrg" && principalMissingOrChanged) {
      fields.push("servicePrincipal")
    }

    if (fields.length === 0) {
      return { action: "noop" as const }
    }

    yield* Effect.logInfo(`${news.displayName} · ${Array.join(fields, ", ")}`)

    return { action: "update" as const }
  }),
  read: ({ olds, output }) => observe(olds, output),
  reconcile: Effect.fn(function* ({ news, output }) {
    let live = yield* observe(news, output)

    if (live === undefined) {
      if ("appId" in news.target) {
        return yield* UnsafeDeployment.make({ message: "Expected existing registration." })
      }

      const { uniqueName } = news.target

      yield* updateApplicationByUniqueName({ tags: [uniqueName], uniqueName, ...manifest(news) }).pipe(
        Effect.updateService(
          HttpClient.HttpClient,
          HttpClient.mapRequest(HttpClientRequest.setHeader("Prefer", "create-if-missing")),
        ),
      )

      const app = yield* getApplicationByUniqueName(news.target).pipe(retryMissing)

      live = yield* inspect(news, app)
    } else if (Struct.keys(live.patch).length > 0) {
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
