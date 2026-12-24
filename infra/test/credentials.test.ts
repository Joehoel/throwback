import * as Interaction from "alchemy/Interaction"
import * as Alchemist from "alchemy/Alchemist"
import { expect, it } from "@effect/vitest"
import { ConfigProvider, Effect, Layer, Redacted, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import * as Graph from "@distilled.cloud/microsoft/Credentials"
import { Auth, audience } from "../Auth.ts"
import { ClientId, TenantId } from "../Clients.ts"

const tenant = "00000000-0000-0000-0000-000000000001"
const token = Graph.Credentials.pipe(Effect.flatten, Effect.map(config => config.bearerToken))
const login = (vars: Record<string, string>) => token.pipe(
  Effect.provide(Layer.unwrap(Auth.githubActions)),
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({
    AZURE_TENANT_ID: tenant, AZURE_CLIENT_ID: "00000000-0000-0000-0000-000000000002",
    ...vars,
  }))),
  Effect.provide(FetchHttpClient.layer),
)

it.effect("never falls back to local credentials outside GitHub", () => Effect.gen(function* () {
  const failure = yield* Effect.flip(login({ OIDC_TOKEN: "untrusted" }))
  expect(failure._tag).toBe("Auth.AccessDenied")
}))

it.effect("exchanges the runner assertion for Graph in the selected tenant", () => Effect.gen(function* () {
  const requests: Request[] = []
  const result = yield* login({
    GITHUB_ACTIONS: "true", ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.test/oidc",
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request", AZURE_OIDC_AUDIENCE: "conflicting",
  }).pipe(Effect.provideService(FetchHttpClient.Fetch, (async (url, init) => {
    requests.push(new Request(url, init))
    return Response.json(requests.length === 1 ? { value: "assertion" } : { access_token: "access", expires_in: 3600 })
  }) as typeof fetch))
  expect(requests[0].url).toBe("https://example.test/oidc?audience=" + encodeURIComponent(audience))
  expect(requests[1].url).toBe(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`)
  const body = new URLSearchParams(yield* Effect.promise(() => requests[1].text()))
  expect(body.get("client_assertion")).toBe("assertion")
  expect(body.get("scope")).toBe("https://graph.microsoft.com/.default")
  expect(Redacted.value(result)).toBe("access")
}))

it.effect("uses PKCE for setup and requests elevated scopes only for bootstrap", () => Effect.gen(function* () {
  for (const mode of ["local", "github", "missing-scope", "missing-role"]) {
    const bootstrap = mode !== "local"
    const ui = Interaction.makeNonInteractive()
    let scope = ""
    const login = token.pipe(
      Effect.provide(Layer.unwrap(Auth.management({
        tenantId: Schema.decodeSync(TenantId)(tenant), clientId: Schema.decodeSync(ClientId)(tenant), bootstrap,
      }))),
      Effect.provideService(Interaction.Interaction, {
        ...ui, terminal: { ...ui.terminal, input: true },
        browserLogin(options) {
          const params = new URL(options.url).searchParams
          expect(params.get("code_challenge_method")).toBe("S256")
          scope = params.get("scope")!
          expect(scope.includes("AppRoleAssignment.ReadWrite.All")).toBe(bootstrap)
          return options.manualCode!.exchange("code")
        },
      }),
      Effect.provideService(FetchHttpClient.Fetch, (async (url, init) => {
        if (String(url).startsWith("https://graph.microsoft.com/")) {
          expect(String(url)).toContain("transitiveMemberOf/graph.directoryRole")
          expect(bootstrap).toBe(true)
          return Response.json({ value: mode === "missing-role" ? [] : [{ roleTemplateId: "e8611ab8-c189-46e8-94e1-60213ab1f814" }] })
        }
        expect(String(url)).toContain(tenant + "/oauth2/v2.0/token")
        expect(await new Request(url, init).text()).toContain("code_verifier=")
        return Response.json({ access_token: "access", refresh_token: "discard", expires_in: 3600, scope: mode === "missing-scope" ? "User.Read" : scope })
      }) as typeof fetch),
      Effect.provide(Alchemist.layer()),
    )
    if (mode === "missing-scope") expect((yield* Effect.flip(login)).message).toContain("Application.ReadWrite.All")
    else if (mode === "missing-role") expect((yield* Effect.flip(login)).message).toContain("Privileged Role Administrator")
    else expect(Redacted.value(yield* login)).toBe("access")
  }
}))
