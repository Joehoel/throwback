import { expect, it } from "@effect/vitest"
import * as Alchemy from "alchemy"
import * as Alchemist from "alchemy/Alchemist"
import { TestClock } from "effect/testing"
import { Effect, Fiber, Layer } from "effect"
import { application, applicationProvider, graphId, type Registration } from "../entra/Application.ts"
import { credentials, guid, missing, ok, withGraph, type Handler } from "./graph.ts"

const spec: Registration = {
  displayName: "Example", target: { uniqueName: "throwback-test" },
  audience: "PersonalMicrosoftAccount", access: [{ type: "Scope", id: guid(9) }],
}
const existing = { ...spec, target: { appId: guid(1) } }
const live = {
  id: guid(2), appId: guid(1), displayName: spec.displayName, tags: ["throwback-test"],
  isFallbackPublicClient: true, signInAudience: spec.audience, api: { requestedAccessTokenVersion: 2 },
  requiredResourceAccess: [{ resourceAppId: graphId, resourceAccess: spec.access }],
}
function plan(props: Registration, state = Alchemy.inMemoryState()) {
  const stack = Alchemy.Stack("Test", {
    state, providers: applicationProvider.pipe(Layer.provideMerge(credentials)),
  }, Effect.gen(function* () {
    const app = yield* application("Example", props)
    return { clientId: app.appId }
  }))
  return Alchemist.plan({ stack, stage: "test", operation: "deploy" })
}

it.effect("uses Graph's unique key, recovers after loss of state and never writes on a cold no-op", () => {
  let app: object | undefined
  let principal: object | undefined
  const writes: string[] = []
  const graph: Handler = (method, path, body, request) => {
    if (method === "GET") {
      const row = path.startsWith("/applications(") ? app : principal
      return row ? Response.json(row) : missing()
    }
    writes.push(method + " " + path)
    if (method === "PATCH") {
      expect(request.headers.get("prefer")).toBe("create-if-missing")
      app = { ...body, appId: guid(1), id: guid(2) }
      return Response.json(app, { status: 201 })
    }
    principal = { id: guid(3), ...body }
    return Response.json(principal, { status: 201 })
  }
  return Effect.gen(function* () {
    const first = yield* plan(spec)
    expect(writes).toEqual([])
    expect(yield* Alchemist.apply(first)).toEqual({ clientId: guid(1) })
    expect(app).toEqual(live)
    yield* Alchemist.apply(yield* plan(spec))
    yield* Alchemist.apply(yield* plan(existing))
    expect(writes).toEqual(["PATCH /applications(uniqueName='throwback-test')", "POST /servicePrincipals"])
  }).pipe(withGraph(graph))
})

it.effect("repairs only the fields that changed", () => {
  const writes: object[] = []
  return plan(existing).pipe(Effect.flatMap(Alchemist.apply), withGraph((method, path, body) => {
    if (method === "GET") return Response.json(path.startsWith("/applications(")
      ? { ...live, isFallbackPublicClient: false, web: { redirectUris: ["https://example.test/"] } } : { id: guid(3) })
    writes.push(body)
    return ok()
  }), Effect.tap(() => Effect.sync(() => expect(writes).toEqual([{ isFallbackPublicClient: true }]))))
})

it.effect("refuses a missing pinned app, a conflicting key or an unexpected grant", () => Effect.gen(function* () {
  for (const [props, reply] of [
    [existing, undefined], [spec, { ...live, tags: [] }],
    [existing, { ...live, requiredResourceAccess: [{ resourceAppId: guid(6) }] }],
  ] as const) {
    const result = yield* plan(props).pipe(Effect.result, withGraph(() => reply ? Response.json(reply) : missing()))
    expect(result._tag).toBe("Failure")
  }
}))

it.effect("resumes a partial setup at the principal and waits for replication", () => {
  let attempts = 0
  return Effect.gen(function* () {
    const apply = yield* Effect.forkChild(Alchemist.apply(yield* plan(spec)))
    while (!apply.pollUnsafe()) yield* TestClock.adjust("1 second")
    yield* Fiber.join(apply)
    expect(attempts).toBe(2)
  }).pipe(withGraph((method, path) => {
    if (method === "GET") return path.startsWith("/applications(") ? Response.json(live) : missing()
    expect(path).toBe("/servicePrincipals")
    return ++attempts === 1 ? missing() : Response.json({ id: guid(3) })
  }))
})

it.effect("refreshes the saved principal ID when the service principal is recreated", () => {
  const state = Alchemy.inMemoryState()
  let principal = guid(3)
  return Effect.gen(function* () {
    yield* Alchemist.apply(yield* plan(spec, state))
    principal = guid(4)
    const refresh = yield* plan(spec, state)
    expect(refresh.resources[0].action).toBe("update")
    yield* Alchemist.apply(refresh)
    expect((yield* plan(spec, state)).resources[0].action).toBe("noop")
  }).pipe(withGraph((method, path) => {
    expect(method).toBe("GET")
    return Response.json(path.startsWith("/applications(") ? live : { id: principal })
  }))
})

it.effect("protects the registration when a stack is destroyed", () => {
  const state = Alchemy.inMemoryState()
  return Effect.gen(function* () {
    yield* Alchemist.apply(yield* plan(existing, state))
    const stack = Alchemy.Stack("Test", {
      state, providers: applicationProvider.pipe(Layer.provideMerge(credentials)),
    }, Effect.void)
    const result = yield* Alchemist.plan({ stack, stage: "test", operation: "destroy" }).pipe(
      Effect.flatMap(Alchemist.apply), Effect.result,
    )
    expect(result._tag).toBe("Failure")
  }).pipe(withGraph((method, path) => {
    expect(method).toBe("GET")
    return Response.json(path.startsWith("/applications(") ? live : { id: guid(3) })
  }))
})
