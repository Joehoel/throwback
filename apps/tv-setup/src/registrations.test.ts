import { expect, it } from "@effect/vitest"
import { ClientId } from "@throwback/entra/ids"
import { type Body, guid, ok, withGraph } from "@throwback/entra/testing"
import { Array, String as Str, Effect } from "effect"

import { Clients } from "./clients.ts"
import { Registrations } from "./registrations.ts"

const { tv } = Clients.make({ tv: ClientId.make(guid(1)) })
const sync = Registrations.sync({ tv }, true)

it.effect("declares a read-only TV grant and leaves a second runner with zero writes", () => {
  const changes = new Map<string, Body>()
  const reads: Array<string> = []
  const writes: Array<string> = []

  return Effect.gen(function* () {
    yield* sync

    expect(writes.sort()).toEqual([tv])

    writes.length = 0

    yield* sync

    expect(writes).toEqual([])
    expect(reads.length).toBeGreaterThan(0)
    expect(Array.every(reads, (request) => Str.startsWith(request, "GET /applications("))).toBe(true)

    const read = { id: "10465720-29dd-4523-a11a-6a75c743c9d9", type: "Scope" }

    expect(changes.get(tv)?.requiredResourceAccess).toEqual([
      { resourceAccess: [read], resourceAppId: "00000003-0000-0000-c000-000000000000" },
    ])
  }).pipe(
    withGraph((method, path, body) => {
      expect(path).toContain(tv)

      const appId = tv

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
