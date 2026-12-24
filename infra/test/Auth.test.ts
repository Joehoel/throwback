import { Credentials as GraphCredentials } from "@distilled.cloud/microsoft/Credentials"
import { expect, it } from "@effect/vitest"
import { layer as alchemistLayer } from "alchemy/Alchemist"
import { Interaction, makeNonInteractive } from "alchemy/Interaction"
import { String as Str, Effect, Layer, Redacted } from "effect"

import { Auth, audience } from "../Auth.ts"
import { ClientId, TenantId } from "../Clients.ts"
import { http, settings } from "./graph.ts"

const tenant = "00000000-0000-0000-0000-000000000001"
const token = GraphCredentials.pipe(
  Effect.flatten,
  Effect.map((config) => config.bearerToken),
)
const accessToken = <E, R>(layer: Layer.Layer<GraphCredentials, E, R>) =>
  Layer.build(layer).pipe(Effect.flatMap((context) => Effect.provideContext(token, context)))
const login = (vars: Record<string, string>) =>
  accessToken(Auth.githubActions).pipe(
    settings({
      AZURE_CLIENT_ID: "00000000-0000-0000-0000-000000000002",
      AZURE_TENANT_ID: tenant,
      ...vars,
    }),
  )

it.layer(alchemistLayer(), { buildPerTest: true })("Auth", (it) => {
  it.effect("never falls back to local credentials outside GitHub", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(login({ OIDC_TOKEN: "untrusted" }))
      expect(failure._tag).toBe("Auth.AccessDenied")
    }),
  )

  it.effect("exchanges the runner assertion for Graph in the selected tenant", () =>
    Effect.gen(function* () {
      const requests: Array<Request> = []
      const result = yield* login({
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request",
        ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.test/oidc",
        AZURE_OIDC_AUDIENCE: "conflicting",
        GITHUB_ACTIONS: "true",
      }).pipe(
        http((request) => {
          requests.push(request)
          return Response.json(
            requests.length === 1 ? { value: "assertion" } : { access_token: "access", expires_in: 3600 },
          )
        }),
      )
      expect(requests[0].url).toBe("https://example.test/oidc?audience=" + encodeURIComponent(audience))
      expect(requests[1].url).toBe(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`)
      const encoded = yield* Effect.promise(() => requests[1].text())
      const body = new URLSearchParams(encoded)
      expect(body.get("client_assertion")).toBe("assertion")
      expect(body.get("scope")).toBe("https://graph.microsoft.com/.default")
      expect(Redacted.value(result)).toBe("access")
    }),
  )

  it.effect("uses PKCE for setup and requests elevated scopes only for bootstrap", () =>
    Effect.gen(function* () {
      for (const mode of ["local", "github", "missing-scope", "missing-role"]) {
        const bootstrap = mode !== "local"
        const ui = makeNonInteractive()
        let scope = ""
        const login = accessToken(
          Auth.management({
            bootstrap,
            clientId: ClientId.make(tenant),
            tenantId: TenantId.make(tenant),
          }),
        ).pipe(
          Effect.provideService(Interaction, {
            ...ui,
            browserLogin(options) {
              const params = new URL(options.url).searchParams
              expect(params.get("code_challenge_method")).toBe("S256")
              scope = params.get("scope")!
              expect(Str.includes(scope, "AppRoleAssignment.ReadWrite.All")).toBe(bootstrap)
              return options.manualCode!.exchange("code")
            },
            terminal: { ...ui.terminal, input: true },
          }),
          http((request) => {
            if (Str.startsWith(request.url, "https://graph.microsoft.com/")) {
              expect(request.url).toContain("transitiveMemberOf/graph.directoryRole")
              expect(bootstrap).toBe(true)
              return Response.json({
                value:
                  mode === "missing-role" ? [] : [{ roleTemplateId: "e8611ab8-c189-46e8-94e1-60213ab1f814" }],
              })
            }
            expect(request.url).toContain(tenant + "/oauth2/v2.0/token")
            return request.text().then((text) => {
              expect(text).toContain("code_verifier=")
              return Response.json({
                access_token: "access",
                expires_in: 3600,
                refresh_token: "discard",
                scope: mode === "missing-scope" ? "User.Read" : scope,
              })
            })
          }),
        )
        if (mode === "missing-scope") {
          expect((yield* Effect.flip(login)).message).toContain("Application.ReadWrite.All")
        } else if (mode === "missing-role") {
          expect((yield* Effect.flip(login)).message).toContain("Privileged Role Administrator")
        } else {
          const access = yield* login
          expect(Redacted.value(access)).toBe("access")
        }
      }
    }),
  )
})
