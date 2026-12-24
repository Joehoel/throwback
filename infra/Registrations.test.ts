import { expect, it } from "@effect/vitest"
import { Array, String as Str, Effect } from "effect"

import { Clients } from "./Clients.ts"
import { ClientId, TenantId } from "./entra/Ids.ts"
import { Registrations } from "./Registrations.ts"
import { type Body, guid, missing, ok, withGraph } from "./test/graph.ts"

const { mcp, tv } = Clients.make({ mcp: ClientId.make(guid(2)), tv: ClientId.make(guid(1)) })
const sync = Registrations.Service.make.pipe(Effect.flatMap((service) => service.sync({ mcp, tv }, true)))

it.effect("declares separate delegated grants and leaves a second runner with zero writes", () => {
  const changes = new Map<string, Body>()
  const reads: Array<string> = []
  const writes: Array<string> = []

  return Effect.gen(function* () {
    yield* sync

    expect(writes.sort()).toEqual([tv, mcp])

    writes.length = 0

    yield* sync

    expect(writes).toEqual([])
    expect(reads.length).toBeGreaterThan(0)
    expect(Array.every(reads, (request) => Str.startsWith(request, "GET /applications("))).toBe(true)

    const read = { id: "10465720-29dd-4523-a11a-6a75c743c9d9", type: "Scope" }
    const write = { id: "5c28f0bf-8a70-41f1-8ab2-9032436ddb65", type: "Scope" }

    expect(changes.get(tv)?.requiredResourceAccess).toEqual([
      { resourceAccess: [read], resourceAppId: "00000003-0000-0000-c000-000000000000" },
    ])

    expect(changes.get(mcp)?.requiredResourceAccess).toEqual([
      { resourceAccess: [read, write], resourceAppId: "00000003-0000-0000-c000-000000000000" },
    ])
  }).pipe(
    withGraph((method, path, body) => {
      const appId = Str.includes(path, tv) ? tv : mcp

      if (method === "PATCH") {
        writes.push(appId)

        changes.set(appId, body)

        return ok()
      }

      reads.push(method + " " + path)

      return Response.json({
        appId,
        id: appId,
        signInAudience: "PersonalMicrosoftAccount",
        ...changes.get(appId),
      })
    }),
  )
})

it.effect("the whole plan fails before apply if the other app is missing", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(sync)

    expect(error.message).toContain("Cannot find Throwback MCP")
  }).pipe(
    withGraph((method, path) => {
      expect(method).toBe("GET")

      if (Str.includes(path, mcp)) {
        return missing()
      }

      return Response.json({ appId: tv, id: guid(3), signInAudience: "PersonalMicrosoftAccount" })
    }),
  ),
)

it.effect("never adds MCP scopes when a recovered registration resolves to the pinned TV ID", () => {
  const writes: Array<string> = []

  return Effect.gen(function* () {
    const service = yield* Registrations.Service.make

    const mixed = service.configure(
      {
        mcp: { uniqueName: "fork-mcp" },
        tv: { appId: tv },
      },
      TenantId.make(guid(5)),
    )

    const failure = yield* Effect.flip(mixed)

    expect(failure.message).toContain("separate registrations")
    expect(writes).toEqual([])
  }).pipe(
    withGraph((method, path) => {
      if (method !== "GET") {
        writes.push(method)
      }

      expect(path).toMatch(/^\/applications\(/)

      return Response.json({
        appId: tv,
        id: guid(3),
        signInAudience: "PersonalMicrosoftAccount",
        tags: ["fork-mcp"],
      })
    }),
  )
})
