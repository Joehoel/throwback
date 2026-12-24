import { expect, it } from "@effect/vitest"
import * as Alchemist from "alchemy/Alchemist"
import { ConfigProvider, Effect } from "effect"
import { deploy } from "../alchemy.run.ts"
import { guid, http, missing, ok } from "./graph.ts"

it.effect("checks runner settings before requesting an OIDC token", () =>
  Effect.gen(function* () {
    for (const invalid of ["APPLY", "AZURE_TENANT_ID"]) {
      const error = yield* Effect.flip(deploy).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({
        THROWBACK_TV_CLIENT_ID: guid(1), THROWBACK_MCP_CLIENT_ID: guid(2),
        AZURE_TENANT_ID: guid(3), AZURE_CLIENT_ID: guid(4), [invalid]: "never-print-me",
      }))))
      expect(error.message).toContain(invalid)
      expect(error.message).not.toContain("never-print-me")
    }
  }).pipe(Effect.provide(Alchemist.layer())))

it.effect("only applies to both pinned clients on explicit request and stops on a missing client", () => {
  const tv = guid(1)
  const mcp = guid(2)
  const writes: string[] = []
  const run = (apply?: string, absent = false) => deploy.pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({
      THROWBACK_TV_CLIENT_ID: tv, THROWBACK_MCP_CLIENT_ID: mcp,
      AZURE_TENANT_ID: guid(3), AZURE_CLIENT_ID: guid(4),
      GITHUB_ACTIONS: "true", ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.test/oidc",
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request", ...(apply && { APPLY: apply }),
    }))),
    http(request => {
      const url = new URL(request.url)
      if (url.host === "example.test") return Response.json({ value: "assertion" })
      if (url.host === "login.microsoftonline.com") return Response.json({ access_token: "ci", expires_in: 3600 })
      expect(url.host).toBe("graph.microsoft.com")
      expect(request.headers.get("authorization")).toBe("Bearer ci")
      if (request.method !== "GET") {
        writes.push(request.method + " " + url.pathname)
        return ok()
      }
      const appId = url.pathname.includes(tv) ? tv : mcp
      if (absent && appId === mcp) return missing()
      return Response.json({ appId, id: appId, signInAudience: "PersonalMicrosoftAccount" })
    }),
    Effect.provide(Alchemist.layer()),
    Effect.scoped,
  )
  return Effect.gen(function* () {
    yield* run()
    yield* run("false")
    yield* Effect.flip(run("true", true))
    expect(writes).toEqual([])
    yield* run("true")
    expect(writes.sort()).toEqual([tv, mcp].map(id => "PATCH /v1.0/applications/" + id))
  })
})
