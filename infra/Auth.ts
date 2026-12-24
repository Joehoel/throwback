import * as GitHub from "@alchemy.run/github"
import * as Azure from "@distilled.cloud/azure/Credentials"
import * as Graph from "@distilled.cloud/microsoft/Credentials"
import * as Me from "@distilled.cloud/microsoft/graph/me"
import { browserOAuth } from "alchemy/Auth/BrowserOAuth"
import { makeOAuthClient } from "alchemy/Auth/OAuthFlow"
import { detectOidcToken } from "alchemy/Auth/OidcToken"
import { Config, ConfigProvider, Data, Effect, Layer, Option, Stream } from "effect"
import { ClientId, TenantId } from "./Clients.ts"

export class AccessDenied extends Data.TaggedError("Auth.AccessDenied")<{ message: string }> {}

export const github = Config.Redacted("GITHUB_TOKEN").pipe(
  Effect.mapError(() => new AccessDenied({ message: "Set GITHUB_TOKEN for the selected repository before running setup." })),
  Effect.map(token => GitHub.fromToken(token)),
)

export const audience = "api://AzureADTokenExchange"

interface Login {
  readonly tenantId: TenantId
  readonly clientId: ClientId
  readonly bootstrap: boolean
}

const login = Effect.fn("Entra.login")(function* ({ tenantId, clientId, bootstrap }: Login) {
  const base = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0`
  const redirectUri = "http://localhost:8417/callback"
  const client = makeOAuthClient({
    clientId, redirectUri, localCallbackUri: redirectUri, auth: { kind: "pkce" },
    endpoints: { authorize: base + "/authorize", token: base + "/token" },
  })
  const permissions = ["Application.ReadWrite.All"]
  if (bootstrap) permissions.push("Directory.Read.All", "AppRoleAssignment.ReadWrite.All")
  const auth = yield* client.authorize(["offline_access", ...permissions])
  const credentials = yield* browserOAuth({
    provider: "Microsoft Entra", url: auth.url, callback: client.callback(auth),
    exchange: input => client.exchangeCallbackInput(input, auth),
  })
  for (const permission of permissions) {
    if (!credentials.scopes.some(s => s === permission || s === "https://graph.microsoft.com/" + permission)) {
      return yield* new AccessDenied({ message: `Missing delegated permission ${permission}.` })
    }
  }
  const graph = Graph.fromBearerToken({ bearerToken: credentials.access })
  if (bootstrap) {
    // Graph application-role grants require Privileged Role Administrator or Global Administrator.
    const role = yield* Me.listTransitiveMemberOfAsDirectoryRole.items({
      consistencyLevel: "eventual", count: true, select: ["roleTemplateId"],
    }).pipe(
      Stream.filter(role => role.roleTemplateId === "e8611ab8-c189-46e8-94e1-60213ab1f814" ||
        role.roleTemplateId === "62e90394-69f5-4237-9190-012177145e10"),
      Stream.runHead,
      Effect.provide(graph),
    )
    if (Option.isNone(role)) {
      return yield* new AccessDenied({ message: "Activate Privileged Role Administrator before configuring GitHub." })
    }
  }
  return graph
})

export const management = (request: Login) => Layer.unwrap(login(request))

export const githubActions = Layer.unwrap(Effect.gen(function* () {
  const { tenantId, clientId } = yield* Config.all({
    tenantId: Config.schema(TenantId, "AZURE_TENANT_ID"),
    clientId: Config.schema(ClientId, "AZURE_CLIENT_ID"),
  }).pipe(Effect.mapError(() => new AccessDenied({ message: "Check AZURE_TENANT_ID and AZURE_CLIENT_ID." })))
  const assertion = yield* detectOidcToken({ token: "OIDC_TOKEN", audience: "AZURE_OIDC_AUDIENCE" }).pipe(
    Effect.provide(ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ AZURE_OIDC_AUDIENCE: audience }), { asPrimary: true })),
  )
  if (assertion?.platform !== "github-actions") {
    return yield* new AccessDenied({ message: "Expected a GitHub Actions OIDC token for Entra." })
  }
  const credentials = yield* Azure.Credentials.pipe(
    Effect.flatten,
    Effect.provide(Azure.fromClientAssertion({ clientId, tenantId, assertion: Effect.succeed(assertion.token) })),
  )
  return Graph.fromBearerToken({ bearerToken: yield* credentials.token(Graph.GRAPH_SCOPE) })
}))

export * as Auth from "./Auth.ts"
