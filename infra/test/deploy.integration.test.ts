import { expect, it } from "@effect/vitest"
import { layer as alchemistLayer } from "alchemy/Alchemist"
import { Array, String as Str, Effect } from "effect"

import { deploy } from "../alchemy.run.ts"
import { guid, settings, http, missing, ok } from "./graph.ts"

it.layer(alchemistLayer(), { buildPerTest: true })("Deploy", (it) => {
  it.effect("checks runner settings before requesting an OIDC token", () =>
    Effect.gen(function* () {
      for (const invalid of ["APPLY", "AZURE_TENANT_ID"]) {
        const requests: Array<string> = []

        const error = yield* Effect.flip(deploy).pipe(
          http((request) => {
            requests.push(request.url)

            return missing()
          }),
          settings({
            AZURE_CLIENT_ID: guid(4),
            AZURE_TENANT_ID: guid(3),
            [invalid]: "never-print-me",
            THROWBACK_MCP_CLIENT_ID: guid(2),
            THROWBACK_TV_CLIENT_ID: guid(1),
          }),
        )

        expect(requests).toEqual([])
        expect(error.message).toContain(invalid)
        expect(error.message).not.toContain("never-print-me")
      }
    }),
  )

  it.effect("only applies to both pinned clients on explicit request and stops on a missing client", () => {
    const tv = guid(1)
    const mcp = guid(2)
    const writes: Array<string> = []
    const graphRequests: Array<Request> = []

    const run = (apply?: string, absent = false) =>
      deploy.pipe(
        settings({
          ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request",
          ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.test/oidc",
          AZURE_CLIENT_ID: guid(4),
          AZURE_TENANT_ID: guid(3),
          GITHUB_ACTIONS: "true",
          THROWBACK_MCP_CLIENT_ID: mcp,
          THROWBACK_TV_CLIENT_ID: tv,
          ...(apply && { APPLY: apply }),
        }),
        http((request) => {
          const url = new URL(request.url)

          if (url.host === "example.test") {
            return Response.json({ value: "assertion" })
          }

          if (url.host === "login.microsoftonline.com") {
            return Response.json({ access_token: "ci", expires_in: 3600 })
          }

          graphRequests.push(request)

          if (request.method !== "GET") {
            writes.push(request.method + " " + url.pathname)

            return ok()
          }

          const appId = Str.includes(url.pathname, tv) ? tv : mcp

          if (absent && appId === mcp) {
            return missing()
          }

          return Response.json({ appId, id: appId, signInAudience: "PersonalMicrosoftAccount" })
        }),
        Effect.scoped,
      )

    return Effect.gen(function* () {
      yield* run()

      yield* run("false")

      const failure = yield* Effect.flip(run("true", true))

      expect(failure.message).toContain("Cannot find Throwback MCP")
      expect(writes).toEqual([])

      yield* run("true")

      expect(writes.sort()).toEqual(Array.map([tv, mcp], (id) => "PATCH /v1.0/applications/" + id))

      for (const request of graphRequests) {
        expect(new URL(request.url).origin).toBe("https://graph.microsoft.com")
        expect(request.headers.get("authorization")).toBe("Bearer ci")
      }
    })
  })
})
