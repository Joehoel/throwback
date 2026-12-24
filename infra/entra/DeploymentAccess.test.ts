import { expect, it } from "@effect/vitest"
import { inMemoryState, RemovalPolicy, Stack } from "alchemy"
import { apply as applyStack, plan as planStack } from "alchemy/Alchemist"
import { String as Str, Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"

import { directory, subject, target } from "../test/directory.fixture.ts"
import { credentials, forkUntilRetry, guid, missing, withGraph } from "../test/graph.ts"
import { DeploymentAccess, accessProvider } from "./DeploymentAccess.ts"
import type { ObjectId } from "./Ids.ts"

const credential = {
  audiences: ["api://AzureADTokenExchange"],
  issuer: "https://token.actions.githubusercontent.com",
  name: "throwback-actions",
  subject: subject + ":environment:throwback-infra",
}

const grant = { appRoleId: "18a4783c-866b-4cc7-a460-3d5e5662c884", principalId: guid(2), resourceId: guid(7) }

function plan(principalId: ObjectId | null = target.principalId) {
  const stack = Stack(
    "Bootstrap",
    {
      providers: accessProvider.pipe(Layer.provideMerge(credentials)),
      state: inMemoryState(),
    },
    Effect.gen(function* () {
      const access = yield* DeploymentAccess("Access", { ...target, principalId }).pipe(
        RemovalPolicy.protect(),
      )

      return { subject: access.subject }
    }),
  )

  return planStack({ operation: "deploy", stack, stage: "test" })
}

it.effect("refuses deployment access without a tenant service principal", () =>
  Effect.gen(function* () {
    const { handle, writes } = directory()
    const error = yield* Effect.flip(plan(null)).pipe(withGraph(handle))

    expect(error.message).toContain("Missing deployment service principal")
    expect(writes).toEqual([])
  }),
)

it.effect("only grants ownership of the clients, then the owned-by role and the exact environment", () => {
  const { grants, handle, ownerRefs, trusts, writes } = directory()

  return Effect.gen(function* () {
    const first = yield* plan()

    expect(writes).toEqual([])

    yield* applyStack(first)

    yield* plan().pipe(Effect.flatMap(applyStack))

    expect(writes).toEqual([
      `/applications/${guid(5)}/owners/$ref`,
      `/applications/${guid(6)}/owners/$ref`,
      `/servicePrincipals/${guid(7)}/appRoleAssignedTo`,
      `/applications/${guid(1)}/federatedIdentityCredentials`,
    ])

    const owner = "https://graph.microsoft.com/v1.0/directoryObjects/" + guid(2)

    expect(ownerRefs).toEqual([owner, owner])

    expect(grants).toEqual([grant])
    expect(trusts).toEqual([credential])
  }).pipe(withGraph(handle))
})

it.effect("rejects malformed or duplicate client object IDs before granting ownership", () =>
  Effect.gen(function* () {
    for (const id of ["", "invalid", guid(6)]) {
      const { handle, writes } = directory()

      const error = yield* Effect.flip(plan()).pipe(
        withGraph((method, path, body, request) =>
          Str.includes(path, guid(3))
            ? Response.json({ appId: guid(3), id, signInAudience: "PersonalMicrosoftAccount" })
            : handle(method, path, body, request),
        ),
      )

      expect(error.message).toContain("separate personal-account clients")
      expect(writes).toEqual([])
    }
  }),
)

it.effect.each([
  { name: "another repository", rows: [{ ...credential, subject: "repo:someone/else" }] },
  { name: "an extra audience", rows: [{ ...credential, audiences: [...credential.audiences, "other"] }] },
  { name: "missing audiences", rows: [{ ...credential, audiences: undefined }] },
  { name: "duplicate credentials", rows: [credential, credential] },
])("refuses $name before granting access", ({ rows }) => {
  const { handle, trusts, writes } = directory()

  trusts.push(...rows)

  return Effect.gen(function* () {
    expect((yield* Effect.flip(plan())).message).toContain("conflicting")
    expect(writes).toEqual([])
  }).pipe(withGraph(handle))
})

it.effect.each(["appRoleId", "principalId", "resourceId"])("refuses a grant with a different %s", (field) => {
  const { grants, handle, writes } = directory()

  grants.push({ ...grant, [field]: guid(99) })

  return Effect.gen(function* () {
    expect((yield* Effect.flip(plan())).message).toContain("Unexpected application permissions")
    expect(writes).toEqual([])
  }).pipe(withGraph(handle))
})

it.effect("retries a newly created principal before granting permissions", () => {
  const { handle, writes } = directory()
  let pending = true
  let meReads = 0

  return Effect.gen(function* () {
    const start = yield* plan().pipe(Effect.flatMap(applyStack), forkUntilRetry)

    yield* TestClock.adjust("299 millis")

    expect(pending).toBe(false)
    expect(writes).toEqual([])

    yield* TestClock.adjust("1 milli")

    yield* Fiber.join(start)

    expect(meReads).toBe(2)
    expect(writes).toHaveLength(4)
  }).pipe(
    withGraph((method, path, body, request) => {
      if (path === "/me") {
        meReads++
      }

      if (pending && path === "/servicePrincipals/" + target.principalId + "/owners") {
        pending = false

        return missing()
      }

      return handle(method, path, body, request)
    }),
  )
})

it.effect("does not grant deployment access to another owner or a principal with unrelated grants", () =>
  Effect.gen(function* () {
    for (const endpoint of ["/owners", "/ownedObjects", "/appRoleAssignments"]) {
      const { handle, writes } = directory()

      const attempt = yield* plan().pipe(
        Effect.flip,
        withGraph((method, path, body, request) =>
          Str.endsWith(path, endpoint)
            ? Response.json({ value: [{ id: guid(99) }] })
            : handle(method, path, body, request),
        ),
      )

      expect(attempt._tag).toBe("Entra.UnsafeDeployment")
      expect(writes).toEqual([])
    }
  }),
)

it.effect("recovers a lost role-grant response without repeating the POST", () => {
  const { grants, handle, trusts, writes } = directory()
  let lost = false

  return Effect.gen(function* () {
    yield* Effect.flip(plan().pipe(Effect.flatMap(applyStack)))

    expect(grants).toHaveLength(1)
    expect(trusts).toHaveLength(0)

    yield* plan().pipe(Effect.flatMap(applyStack))

    expect(writes).toHaveLength(4)
    expect(trusts).toHaveLength(1)
  }).pipe(
    withGraph((method, path, body, request) => {
      const response = handle(method, path, body, request)

      if (!lost && Str.endsWith(path, "appRoleAssignedTo")) {
        lost = true

        return new Response(null, { status: 503 })
      }

      return response
    }),
  )
})
