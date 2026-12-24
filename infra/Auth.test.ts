import { Credentials as GraphCredentials } from "@distilled.cloud/microsoft/Credentials"
import { expect, it } from "@effect/vitest"
import { layer as alchemistLayer } from "alchemy/Alchemist"
import { Interaction, makeNonInteractive } from "alchemy/Interaction"
import { Array, Effect, Layer, Redacted, String as Str } from "effect"

import { Auth } from "./Auth.ts"
import { ClientId, TenantId } from "./entra/Ids.ts"
import { http, settings } from "./test/graph.ts"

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

      expect(requests[0].url).toBe(
        "https://example.test/oidc?audience=" + encodeURIComponent("api://AzureADTokenExchange"),
      )

      expect(requests[1].url).toBe(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`)

      const encoded = yield* Effect.promise(() => requests[1].text())
      const body = new URLSearchParams(encoded)

      expect(body.get("client_assertion")).toBe("assertion")
      expect(body.get("scope")).toBe("https://graph.microsoft.com/.default")
      expect(Redacted.value(result)).toBe("access")
    }),
  )

  const approved = { access: "access" }
  const required = ["Application.ReadWrite.All", "offline_access"]
  const elevated = [...required, "Directory.Read.All", "AppRoleAssignment.ReadWrite.All"]
  const roleEndpoint = "/v1.0/me/transitiveMemberOf/graph.directoryRole"

  it.effect.each([
    { bootstrap: false, expected: approved, mode: "local", reads: [], scopes: required },
    {
      bootstrap: false,
      expected: approved,
      mode: "graph-scoped",
      reads: [],
      scopes: required,
      tokenScope: "https://graph.microsoft.com/Application.ReadWrite.All",
    },
    { bootstrap: true, expected: approved, mode: "github", reads: [roleEndpoint], scopes: elevated },
    {
      bootstrap: true,
      expected: { error: "Auth.AccessDenied", message: expect.stringContaining("Application.ReadWrite.All") },
      mode: "missing-scope",
      reads: [],
      scopes: elevated,
      tokenScope: "User.Read",
    },
    {
      bootstrap: true,
      expected: {
        error: "Auth.AccessDenied",
        message: expect.stringContaining("Privileged Role Administrator"),
      },
      mode: "missing-role",
      reads: [roleEndpoint],
      scopes: elevated,
    },
  ])(
    "uses PKCE and checks the requested permissions for $mode",
    ({ bootstrap, expected, mode, reads, scopes, tokenScope }) =>
      Effect.gen(function* () {
        const ui = makeNonInteractive()
        const queries: Array<string> = []
        const tokens: Array<Request> = []
        let authorize = new URLSearchParams()

        const result = yield* accessToken(
          Auth.management({
            bootstrap,
            clientId: ClientId.make(tenant),
            tenantId: TenantId.make(tenant),
          }),
        ).pipe(
          Effect.provideService(Interaction, {
            ...ui,
            browserLogin(options) {
              authorize = new URL(options.url).searchParams

              return options.manualCode!.exchange("code")
            },
            terminal: { ...ui.terminal, input: true },
          }),
          http((request) => {
            const url = new URL(request.url)

            if (url.origin === "https://graph.microsoft.com") {
              queries.push(url.pathname)

              return Response.json({
                value:
                  mode === "missing-role" ? [] : [{ roleTemplateId: "e8611ab8-c189-46e8-94e1-60213ab1f814" }],
              })
            }

            tokens.push(request)

            return Response.json({
              access_token: "access",
              expires_in: 3600,
              refresh_token: "discard",
              scope: tokenScope ?? authorize.get("scope"),
            })
          }),
          Effect.match({
            onFailure: (error) => ({ error: error._tag, message: error.message }),
            onSuccess: (access) => ({ access: Redacted.value(access) }),
          }),
        )

        expect(authorize.get("code_challenge_method")).toBe("S256")
        expect(authorize.get("code_challenge")).toBeTruthy()
        expect(new Set(Str.split(authorize.get("scope") ?? "", " "))).toEqual(new Set(scopes))

        expect(Array.map(tokens, (token) => token.url)).toEqual([
          `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
        ])

        const encoded = yield* Effect.promise(() => tokens[0].text())

        expect(new URLSearchParams(encoded).get("code_verifier")).toBeTruthy()
        expect(queries).toEqual(reads)
        expect(result).toEqual(expected)
      }),
  )
})
