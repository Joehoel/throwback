import { expect, it } from "@effect/vitest"
import * as Alchemist from "alchemy/Alchemist"
import { Effect, Redacted } from "effect"
import { applications, preview } from "../alchemy.run.ts"
import { graphId } from "../entra/Application.ts"
import { guid, missing, ok, withGraph } from "./graph.ts"

const tv = guid(1)
const mcp = guid(2)
const stack = () => applications(Redacted.make("test"), { appId: tv }, { appId: mcp })

it.effect("declares separate delegated grants and leaves a second runner with zero writes", () => {
  const changes = new Map<string, Record<string, unknown>>()
  const writes: string[] = []
  return Effect.gen(function* () {
    for (let n = 0; n < 2; n++) yield* Alchemist.apply(yield* preview(stack(), "prod"))
    expect(writes.sort()).toEqual([tv, mcp])
    function grants(id: string) {
      return (changes.get(id)!.requiredResourceAccess as { resourceAppId: string, resourceAccess: object[] }[])[0]
    }
    expect(grants(tv)).toEqual({ resourceAppId: graphId, resourceAccess: [
      { type: "Scope", id: "10465720-29dd-4523-a11a-6a75c743c9d9" },
    ] })
    expect(grants(mcp).resourceAccess).toEqual([
      ...grants(tv).resourceAccess, { type: "Scope", id: "5c28f0bf-8a70-41f1-8ab2-9032436ddb65" },
    ])
  }).pipe(withGraph((method, path, body) => {
    const appId = path.includes(tv) ? tv : mcp
    if (method === "PATCH") {
      writes.push(appId)
      changes.set(appId, body)
      return ok()
    }
    expect(method).toBe("GET")
    if (path.startsWith("/servicePrincipals")) return Response.json({ id: guid(9) })
    return Response.json({ appId, id: appId, signInAudience: "PersonalMicrosoftAccount", ...changes.get(appId) })
  }))
})

it.effect("the whole plan fails before apply if the other app is missing", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(preview(stack(), "prod"))
    expect(error.message).toContain("Cannot find Throwback MCP")
  }).pipe(withGraph((method, path) => {
    expect(method).toBe("GET")
    if (path.includes(mcp)) return missing()
    return Response.json({ appId: tv, id: guid(3), signInAudience: "PersonalMicrosoftAccount" })
  })))

it.effect("never adds MCP scopes when a recovered registration resolves to the pinned TV ID", () => {
  const writes: string[] = []
  return Effect.gen(function* () {
    const mixed = applications(Redacted.make("test"), { appId: tv }, { uniqueName: "fork-mcp" })
    const failure = yield* Effect.flip(preview(mixed, "test"))
    expect(failure.message).toContain("separate registrations")
    expect(writes).toEqual([])
  }).pipe(withGraph((method, path) => {
    if (method !== "GET") writes.push(method)
    if (path.startsWith("/servicePrincipals")) return Response.json({ id: guid(9) })
    return Response.json({ appId: tv, id: guid(3), tags: ["fork-mcp"], signInAudience: "PersonalMicrosoftAccount" })
  }))
})
