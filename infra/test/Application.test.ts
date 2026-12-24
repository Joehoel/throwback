import { expect, it } from "@effect/vitest"
import { Stack, inMemoryState, RemovalPolicy } from "alchemy"
import { apply as applyStack, plan as planStack } from "alchemy/Alchemist"
import { Array, String as Str, Effect, Fiber, Layer, Result, Schema } from "effect"
import { TestClock } from "effect/testing"

import { ClientId } from "../Clients.ts"
import { Deployment } from "../Deployment.ts"
import { Application, applicationProvider } from "../entra/Application.ts"
import { changes, graphId, manifest, type Registration } from "../entra/Manifest.ts"
import { credentials, guid, missing, ok, withGraph, type Handler } from "./graph.ts"

const spec: Registration = {
  access: [{ id: guid(9), type: "Scope" }],
  audience: "PersonalMicrosoftAccount",
  displayName: "Example",
  target: { uniqueName: "throwback-test" },
}
const existing = { ...spec, target: { appId: ClientId.make(guid(1)) } }
const live = {
  api: { requestedAccessTokenVersion: 2 },
  appId: guid(1),
  displayName: spec.displayName,
  id: guid(2),
  isFallbackPublicClient: true,
  requiredResourceAccess: [{ resourceAccess: spec.access, resourceAppId: graphId }],
  signInAudience: spec.audience,
  tags: ["throwback-test"],
}
const deployment = { ...spec, access: [{ id: guid(9), type: "Role" }], audience: "AzureADMyOrg" as const }
const deployed = {
  ...live,
  isFallbackPublicClient: false,
  requiredResourceAccess: [{ resourceAccess: deployment.access, resourceAppId: graphId }],
  signInAudience: deployment.audience,
}
it.prop(
  "permissions are order independent and the minimal patch converges",
  [Schema.Boolean, Schema.Boolean, Schema.String],
  ([reverse, omit, displayName]) => {
    const access = [...spec.access, { id: guid(8), type: "Scope" }]
    const props = { ...spec, access }
    const current = reverse ? Array.reverse(access) : access
    const observed = {
      ...manifest(props),
      displayName,
      requiredResourceAccess: [{ resourceAccess: omit ? current.slice(1) : current, resourceAppId: graphId }],
    }
    const patch = Result.getOrThrow(changes(props)(observed))
    expect("requiredResourceAccess" in patch).toBe(omit)
    expect(Result.getOrThrow(changes(props)({ ...observed, ...patch }))).toEqual({})
  },
)

function plan(props: Registration, state = inMemoryState()) {
  const stack = Stack(
    "Test",
    {
      providers: applicationProvider.pipe(Layer.provideMerge(credentials)),
      state,
    },
    Effect.gen(function* () {
      const app = yield* Application("Example", props).pipe(RemovalPolicy.protect())
      return { clientId: app.appId }
    }),
  )
  return planStack({ operation: "deploy", stack, stage: "test" })
}

it.effect("creates and recovers a personal account registration without a service principal", () => {
  let app: object | undefined
  const writes: Array<string> = []
  const graph: Handler = (method, path, body, request) => {
    if (Str.startsWith(path, "/servicePrincipals")) {
      return method === "GET"
        ? missing()
        : Response.json(
            {
              error: { code: "Request_BadRequest", message: "Personal Microsoft accounts only" },
            },
            { status: 400 },
          )
    }
    if (method === "GET") {
      return app !== undefined ? Response.json(app) : missing()
    }
    writes.push(method + " " + path)
    expect(request.headers.get("prefer")).toBe("create-if-missing")
    app = { ...body, appId: guid(1), id: guid(2) }
    return Response.json(app, { status: 201 })
  }
  return Effect.gen(function* () {
    const first = yield* plan(spec)
    expect(writes).toEqual([])
    const result = yield* applyStack(first)
    expect(result).toEqual({ clientId: guid(1) })
    expect(app).toEqual(live)
    yield* plan(spec).pipe(Effect.flatMap(applyStack))
    yield* plan(existing).pipe(Effect.flatMap(applyStack))
    expect(writes).toEqual(["PATCH /applications(uniqueName='throwback-test')"])
  }).pipe(withGraph(graph))
})

it.effect("repairs only the fields that changed", () => {
  const writes: Array<object> = []
  return plan(existing).pipe(
    Effect.flatMap(applyStack),
    withGraph((method, _path, body) => {
      if (method === "GET") {
        return Response.json({
          ...live,
          isFallbackPublicClient: false,
          web: { redirectUris: ["https://example.test/"] },
        })
      }
      writes.push(body)
      return ok()
    }),
    Effect.tap(() => Effect.sync(() => expect(writes).toEqual([{ isFallbackPublicClient: true }]))),
  )
})

it.effect("refuses a missing pinned app, a conflicting key or an unexpected grant", () =>
  Effect.gen(function* () {
    for (const [props, reply] of [
      [existing, undefined],
      [spec, { ...live, tags: [] }],
      [existing, { ...live, appId: guid(5) }],
      [existing, { ...live, requiredResourceAccess: [{ resourceAppId: guid(6) }] }],
    ] as const) {
      const result = yield* plan(props).pipe(
        Effect.result,
        withGraph(() => (reply !== undefined ? Response.json(reply) : missing())),
      )
      expect(result._tag).toBe("Failure")
    }
  }),
)

it.effect("resumes a partial deployment registration at the principal and waits for replication", () => {
  let attempts = 0
  return Effect.gen(function* () {
    const preview = yield* plan(deployment)
    const apply = yield* Effect.forkChild(applyStack(preview))
    yield* TestClock.adjust("1 second")
    yield* Fiber.join(apply)
    expect(attempts).toBe(2)
  }).pipe(
    withGraph((method, path) => {
      if (method === "GET") {
        return Str.startsWith(path, "/applications(") ? Response.json(deployed) : missing()
      }
      expect(path).toBe("/servicePrincipals")
      return ++attempts === 1 ? missing() : Response.json({ id: guid(3) })
    }),
  )
})

it.effect("rejects a replaced application object on a warm plan", () => {
  const state = inMemoryState()
  let app = live
  return Effect.gen(function* () {
    yield* plan(existing, state).pipe(Effect.flatMap(applyStack))
    app = { ...live, id: guid(5) }
    const error = yield* Effect.flip(plan(existing, state))
    expect(error._tag).toBe("Entra.RegistrationConflict")
  }).pipe(withGraph(() => Response.json(app)))
})

it.effect("refreshes the saved principal ID when the service principal is recreated", () => {
  const state = inMemoryState()
  let principal = guid(3)
  return Effect.gen(function* () {
    yield* plan(deployment, state).pipe(Effect.flatMap(applyStack))
    principal = guid(4)
    const refresh = yield* plan(deployment, state)
    expect(refresh.resources[0].action).toBe("update")
    yield* applyStack(refresh)
    expect((yield* plan(deployment, state)).resources[0].action).toBe("noop")
  }).pipe(
    withGraph((method, path) => {
      expect(method).toBe("GET")
      return Response.json(Str.startsWith(path, "/applications(") ? deployed : { id: principal })
    }),
  )
})

it.effect("protects the registration when a stack is destroyed", () => {
  const state = inMemoryState()
  return Effect.gen(function* () {
    yield* plan(existing, state).pipe(Effect.flatMap(applyStack))
    const stack = Stack(
      "Test",
      {
        providers: applicationProvider.pipe(Layer.provideMerge(credentials)),
        state,
      },
      Effect.void,
    )
    const rejected = yield* Effect.flip(
      Deployment.execute(
        stack,
        Deployment.Mode.Bootstrap({
          message: "Must not ask",
          stage: "test",
        }),
      ),
    )
    expect(rejected.message).toMatch(/destructive plan|protected/i)
    const result = yield* planStack({ operation: "destroy", stack, stage: "test" }).pipe(
      Effect.flatMap(applyStack),
      Effect.result,
    )
    expect(result._tag).toBe("Failure")
  }).pipe(
    withGraph((method) => {
      expect(method).toBe("GET")
      return Response.json(live)
    }),
  )
})
