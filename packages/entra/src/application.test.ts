import { expect, it } from "@effect/vitest"
import { Stack, inMemoryState } from "alchemy"
import { apply as applyStack, plan as planStack } from "alchemy/Alchemist"
import { Array, String as Str, Effect, Fiber, Layer, Result, Schema } from "effect"
import { TestClock } from "effect/testing"

import { credentials, forkUntilRetry, guid, missing, ok, withGraph, type Handler } from "../test/graph.ts"
import { Application, applicationProvider } from "./application.ts"
import { Deployment } from "./deployment.ts"
import { ClientId } from "./ids.ts"
import { changes, manifest, type Registration } from "./manifest.ts"

const graphId = "00000003-0000-0000-c000-000000000000"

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
      const app = yield* Application("Example", props)

      return { clientId: app.appId }
    }),
  )

  return planStack({ operation: "deploy", stack, stage: "test" })
}

it.effect("creates and recovers a personal account registration without a service principal", () => {
  let app: object | undefined
  const writes: Array<{ operation: string; prefer: string | null }> = []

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

    writes.push({ operation: method + " " + path, prefer: request.headers.get("prefer") })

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

    expect(writes).toEqual([
      { operation: "PATCH /applications(uniqueName='throwback-test')", prefer: "create-if-missing" },
    ])
  }).pipe(withGraph(graph))
})

it.effect("retries a newly created application and verifies its tag before accepting it", () => {
  let writes = 0
  let readsAfterCreation = 0

  return Effect.gen(function* () {
    const apply = yield* plan(spec).pipe(Effect.flatMap(applyStack), Effect.flip, forkUntilRetry)

    yield* TestClock.adjust("300 millis")

    const error = yield* Fiber.join(apply)

    expect(error).toMatchObject({ _tag: "Entra.RegistrationConflict", reason: "identity" })
    expect(writes).toBe(1)
    expect(readsAfterCreation).toBe(2)
  }).pipe(
    withGraph((method) => {
      if (method === "PATCH") {
        writes++

        return ok()
      }

      if (writes === 0) {
        return missing()
      }

      readsAfterCreation++

      return readsAfterCreation === 1 ? missing() : Response.json({ ...live, tags: [] })
    }),
  )
})

it.effect("repairs only the fields that changed", () => {
  const writes: Array<object> = []

  return plan(existing).pipe(
    Effect.flatMap(applyStack),
    withGraph((method, _path, body) => {
      if (method === "GET") {
        return Response.json({
          ...live,
          description: "Owner supplied description",
          isFallbackPublicClient: false,
        })
      }

      writes.push(body)

      return ok()
    }),
    Effect.tap(() => Effect.sync(() => expect(writes).toEqual([{ isFallbackPublicClient: true }]))),
  )
})

it.effect.each([
  {
    expected: { _tag: "Entra.RegistrationConflict", reason: "redirect" },
    name: "confidential web app cannot be repurposed as a public TV client",
    props: existing,
    reply: { ...live, web: { redirectUris: ["https://example.test/"] } },
  },
  {
    expected: { _tag: "Entra.RegistrationMissing" },
    name: "missing pinned application",
    props: existing,
    reply: undefined,
  },
  {
    expected: { _tag: "Entra.RegistrationConflict", reason: "identity" },
    name: "conflicting key",
    props: spec,
    reply: { ...live, tags: [] },
  },
  {
    expected: { _tag: "Entra.RegistrationConflict", reason: "identity" },
    name: "named application without tags",
    props: spec,
    reply: { ...live, tags: undefined },
  },
  {
    expected: { _tag: "Entra.RegistrationConflict", reason: "identity" },
    name: "mismatched application ID",
    props: existing,
    reply: { ...live, appId: guid(5) },
  },
  {
    expected: { _tag: "Entra.RegistrationConflict", reason: "permissions" },
    name: "foreign API",
    props: existing,
    reply: { ...live, requiredResourceAccess: [{ resourceAppId: guid(6) }] },
  },
  {
    expected: { _tag: "Entra.RegistrationConflict", reason: "permissions" },
    name: "unexpected Graph grant",
    props: existing,
    reply: {
      ...live,
      requiredResourceAccess: [{ resourceAccess: [{ id: guid(5), type: "Scope" }], resourceAppId: graphId }],
    },
  },
  {
    expected: { _tag: "Entra.RegistrationConflict", reason: "audience" },
    name: "different account type",
    props: existing,
    reply: deployed,
  },
])("rejects a $name before any writes", ({ expected, props, reply }) => {
  const methods = new Set<string>()

  return Effect.gen(function* () {
    const error = yield* Effect.flip(plan(props))

    expect(error).toMatchObject(expected)
    expect([...methods]).toEqual(["GET"])
  }).pipe(
    withGraph((method) => {
      methods.add(method)

      return reply === undefined ? missing() : Response.json(reply)
    }),
  )
})

it.effect.each(["passwordCredentials", "keyCredentials"])("rejects deployment apps with %s", (key) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(plan(deployment))

    expect(error._tag).toBe("Entra.UnsafeDeployment")
    expect(error.message).toContain("keys or passwords")
  }).pipe(
    withGraph((_method, path) =>
      Str.startsWith(path, "/applications(")
        ? Response.json({ ...deployed, [key]: [{ keyId: guid(12) }] })
        : Response.json({ id: guid(3) }),
    ),
  ),
)

it.effect("resumes a partial deployment registration at the principal and waits for replication", () => {
  const attempts: Array<string> = []

  return Effect.gen(function* () {
    const apply = yield* plan(deployment).pipe(Effect.flatMap(applyStack), forkUntilRetry)

    yield* TestClock.adjust("1 second")

    yield* Fiber.join(apply)

    expect(attempts).toEqual(["POST /servicePrincipals", "POST /servicePrincipals"])
  }).pipe(
    withGraph((method, path) => {
      if (method === "GET") {
        return Str.startsWith(path, "/applications(") ? Response.json(deployed) : missing()
      }

      attempts.push(method + " " + path)

      return attempts.length === 1 ? missing() : Response.json({ id: guid(3) })
    }),
  )
})

it.effect.each([
  { field: "id", props: existing },
  { field: "appId", props: spec },
])("rejects a changed $field on a warm plan", ({ field, props }) => {
  const state = inMemoryState()
  let app = live

  return Effect.gen(function* () {
    yield* plan(props, state).pipe(Effect.flatMap(applyStack))

    app = { ...live, [field]: guid(5) }

    const error = yield* Effect.flip(plan(props, state))

    expect(error).toMatchObject({ _tag: "Entra.RegistrationConflict", reason: "identity" })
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

    expect(rejected.message).toBe("Refusing a destructive plan.")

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
