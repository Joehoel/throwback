import * as Azure from "@distilled.cloud/azure/Credentials"
import * as Graph from "@distilled.cloud/microsoft/Credentials"
import * as Me from "@distilled.cloud/microsoft/graph/me"
import { browserOAuth } from "alchemy/Auth/BrowserOAuth"
import { makeOAuthClient } from "alchemy/Auth/OAuthFlow"
import { detectOidcToken } from "alchemy/Auth/OidcToken"
import { Config, ConfigProvider, Data, Effect, Schema, Stream } from "effect"

export class SetupError extends Data.TaggedError("Throwback.SetupError")<{ message: string }> {}

// Entra's well-known app IDs are GUIDs, not necessarily RFC 9562 UUIDs.
export const Guid = Schema.String.check(Schema.isPattern(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i))
export const tenant = Config.schema(Guid, "AZURE_TENANT_ID")
export const audience = "api://AzureADTokenExchange"

export const managementLogin = Effect.fn("Entra.login")(function* (
  tenantId: string, clientId: string, bootstrap: boolean,
) {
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
      return yield* new SetupError({ message: `Missing delegated permission ${permission}.` })
    }
  }
  if (bootstrap) {
    // Graph application-role grants require Privileged Role Administrator or Global Administrator.
    const roles = yield* Stream.runCollect(Me.listTransitiveMemberOfAsDirectoryRole.items({
      consistencyLevel: "eventual", count: true, select: ["roleTemplateId"],
    })).pipe(Effect.provide(Graph.fromBearerToken({ bearerToken: credentials.access })))
    if (!roles.some(role => role.roleTemplateId === "e8611ab8-c189-46e8-94e1-60213ab1f814" ||
      role.roleTemplateId === "62e90394-69f5-4237-9190-012177145e10")) {
      return yield* new SetupError({ message: "Activate Privileged Role Administrator before configuring GitHub." })
    }
  }
  return credentials.access
})

export const deploymentLogin = Effect.gen(function* () {
  const tenantId = yield* tenant
  const clientId = yield* Config.schema(Guid, "AZURE_CLIENT_ID")
  const assertion = yield* detectOidcToken({ token: "OIDC_TOKEN", audience: "AZURE_OIDC_AUDIENCE" }).pipe(
    Effect.provide(ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ AZURE_OIDC_AUDIENCE: audience }), { asPrimary: true })),
  )
  if (assertion?.platform !== "github-actions") {
    return yield* new SetupError({ message: "Expected a GitHub Actions OIDC token for Entra." })
  }
  const credentials = yield* Azure.Credentials.pipe(
    Effect.flatten,
    Effect.provide(Azure.fromClientAssertion({ clientId, tenantId, assertion: Effect.succeed(assertion.token) })),
  )
  return yield* credentials.token(Graph.GRAPH_SCOPE)
})
