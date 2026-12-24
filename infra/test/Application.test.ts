import { expect, it } from "@effect/vitest"
import * as Alchemy from "alchemy"
import * as Alchemist from "alchemy/Alchemist"
import { TestClock } from "effect/testing"
import { Effect, Fiber, Layer, Result, Schema } from "effect"
import { application, applicationProvider } from "../entra/Application.ts"
import { changes, graphId, manifest, type Registration } from "../entra/Manifest.ts"
import { Deployment } from "../Deployment.ts"
import { ClientId } from "../Clients.ts"
import { credentials, guid, missing, ok, withGraph, type Handler } from "./graph.ts"

const spec: Registration = {
  displayName: "Example", target: { uniqueName: "throwback-test" },
  audience: "PersonalMicrosoftAccount", access: [{ type: "Scope", id: guid(9) }],
}
const existing = { ...spec, target: { appId: Schema.decodeSync(ClientId)(guid(1)) } }
const live = {
  id: guid(2), appId: guid(1), displayName: spec.displayName, tags: ["throwback-test"],
  isFallbackPublicClient: true, signInAudience: spec.audience, api: { requestedAccessTokenVersion: 2 },
  requiredResourceAccess: [{ resourceAppId: graphId, resourceAccess: spec.access }],
}
const deployment = { ...spec, audience: "AzureADMyOrg" as const, access: [{ type: "Role", id: guid(9) }] }
const deployed = {
  ...live, signInAudience: deployment.audience, isFallbackPublicClient: false,
  requiredResourceAccess: [{ resourceAppId: graphId, resourceAccess: deployment.access }],
}
it.prop("permissions are order independent and the minimal patch converges",
  [Schema.Boolean, Schema.Boolean, Schema.String], ([reverse, omit, displayName]) => {
    const access = [...spec.access, { type: "Scope", id: guid(8) }]
    const props = { ...spec, access }
    const current = reverse ? access.toReversed() : access
    const observed = {
      ...manifest(props), displayName,
      requiredResourceAccess: [{ resourceAppId: graphId, resourceAccess: omit ? current.slice(1) : current }],
    }
    const patch = Result.getOrThrow(changes(props, observed))
    expect("requiredResourceAccess" in patch).toBe(omit)
    expect(Result.getOrThrow(changes(props, { ...observed, ...patch }))).toEqual({})
  })

function plan(props: Registration, state = Alchemy.inMemoryState()) {
  const stack = Alchemy.Stack("Test", {
    state, providers: applicationProvider.pipe(Layer.provideMerge(credentials)),
  }, Effect.gen(function* () {
    const app = yield* application("Example", props)
    return { clientId: app.appId }
  }))
  return Alchemist.plan({ stack, stage: "test", operation: "deploy" })
}

it.effect("creates and recovers a personal account registration without a service principal", () => {
  let app: object | undefined
  const writes: string[] = []
  const graph: Handler = (method, path, body, request) => {
    if (path.startsWith("/servicePrincipals")) {
      return method === "GET" ? missing() : Response.json({
        error: { code: "Request_BadRequest", message: "Personal Microsoft accounts only" },
      }, { status: 400 })
    }
    if (method === "GET") return app ? Response.json(app) : missing()
    writes.push(method + " " + path)
    expect(request.headers.get("prefer")).toBe("create-if-missing")
    app = { ...body, appId: guid(1), id: guid(2) }
    return Response.json(app, { status: 201 })
  }
  return Effect.gen(function* () {
    const first = yield* plan(spec)
    expect(writes).toEqual([])
    expect(yield* Alchemist.apply(first)).toEqual({ clientId: guid(1) })
    expect(app).toEqual(live)
    yield* Alchemist.apply(yield* plan(spec))
    yield* Alchemist.apply(yield* plan(existing))
    expect(writes).toEqual(["PATCH /applications(uniqueName='throwback-test')"])
  }).pipe(withGraph(graph))
})

it.effect("repairs only the fields that changed", () => {
  const writes: object[] = []
  return plan(existing).pipe(Effect.flatMap(Alchemist.apply), withGraph((method, _path, body) => {
    if (method === "GET") return Response.json({
      ...live, isFallbackPublicClient: false, web: { redirectUris: ["https://example.test/"] },
    })
    writes.push(body)
    return ok()
  }), Effect.tap(() => Effect.sync(() => expect(writes).toEqual([{ isFallbackPublicClient: true }]))))
})

it.effect("refuses a missing pinned app, a conflicting key or an unexpected grant", () => Effect.gen(function* () {
  for (const [props, reply] of [
    [existing, undefined], [spec, { ...live, tags: [] }], [existing, { ...live, appId: guid(5) }],
    [existing, { ...live, requiredResourceAccess: [{ resourceAppId: guid(6) }] }],
  ] as const) {
    const result = yield* plan(props).pipe(Effect.result, withGraph(() => reply ? Response.json(reply) : missing()))
    expect(result._tag).toBe("Failure")
  }
}))

it.effect("resumes a partial deployment registration at the principal and waits for replication", () => {
  let attempts = 0
  return Effect.gen(function* () {
    const apply = yield* Effect.forkChild(Alchemist.apply(yield* plan(deployment)))
    yield* TestClock.adjust("1 second")
    yield* Fiber.join(apply)
    expect(attempts).toBe(2)
  }).pipe(withGraph((method, path) => {
    if (method === "GET") return path.startsWith("/applications(") ? Response.json(deployed) : missing()
    expect(path).toBe("/servicePrincipals")
    return ++attempts === 1 ? missing() : Response.json({ id: guid(3) })
  }))
})

it.effect("rejects a replaced application object on a warm plan", () => {
  const state = Alchemy.inMemoryState()
  let app = live
  return Effect.gen(function* () {
    yield* Alchemist.apply(yield* plan(existing, state))
    app = { ...live, id: guid(5) }
    const error = yield* Effect.flip(plan(existing, state))
    expect(error._tag).toBe("Entra.RegistrationConflict")
  }).pipe(withGraph(() => Response.json(app)))
})

it.effect("refreshes the saved principal ID when the service principal is recreated", () => {
  const state = Alchemy.inMemoryState()
  let principal = guid(3)
  return Effect.gen(function* () {
    yield* Alchemist.apply(yield* plan(deployment, state))
    principal = guid(4)
    const refresh = yield* plan(deployment, state)
    expect(refresh.resources[0].action).toBe("update")
    yield* Alchemist.apply(refresh)
    expect((yield* plan(deployment, state)).resources[0].action).toBe("noop")
  }).pipe(withGraph((method, path) => {
    expect(method).toBe("GET")
    return Response.json(path.startsWith("/applications(") ? deployed : { id: principal })
  }))
})

it.effect("protects the registration when a stack is destroyed", () => {
  const state = Alchemy.inMemoryState()
  return Effect.gen(function* () {
    yield* Alchemist.apply(yield* plan(existing, state))
    const stack = Alchemy.Stack("Test", {
      state, providers: applicationProvider.pipe(Layer.provideMerge(credentials)),
    }, Effect.void)
    const rejected = yield* Effect.flip(Deployment.execute(stack, {
      _tag: "Bootstrap", stage: "test", message: "Must not ask",
    }))
    expect(rejected.message).toMatch(/destructive plan|protected/i)
    const result = yield* Alchemist.plan({ stack, stage: "test", operation: "destroy" }).pipe(
      Effect.flatMap(Alchemist.apply), Effect.result,
    )
    expect(result._tag).toBe("Failure")
  }).pipe(withGraph(method => {
    expect(method).toBe("GET")
    return Response.json(live)
  }))
})
