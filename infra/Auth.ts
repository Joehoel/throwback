import { fromToken } from "@alchemy.run/github"
import { Credentials as AzureCredentials, fromClientAssertion } from "@distilled.cloud/azure/Credentials"
import { GRAPH_SCOPE, fromBearerToken } from "@distilled.cloud/microsoft/Credentials"
import { listTransitiveMemberOfAsDirectoryRole } from "@distilled.cloud/microsoft/graph/me"
import { browserOAuth } from "alchemy/Auth/BrowserOAuth"
import { makeOAuthClient } from "alchemy/Auth/OAuthFlow"
import { detectOidcToken } from "alchemy/Auth/OidcToken"
import { Array, Config, ConfigProvider, Effect, Layer, Option, Schema, Stream } from "effect"

import { ClientId, TenantId } from "./Clients.ts"

export class AccessDenied extends Schema.TaggedError<AccessDenied, { readonly brand: unique symbol }>()(
  "Auth.AccessDenied",
  { message: Schema.String },
) {}

export const github = Config.Redacted("GITHUB_TOKEN").pipe(
  Effect.mapBoth({
    onFailure: () =>
      AccessDenied.make({ message: "Set GITHUB_TOKEN for the selected repository before running setup." }),
    onSuccess: fromToken,
  }),
)

export const audience = "api://AzureADTokenExchange"

interface Login {
  readonly bootstrap: boolean
  readonly clientId: ClientId
  readonly tenantId: TenantId
}

const login = Effect.fn("Entra.login")(function* ({ bootstrap, clientId, tenantId }: Login) {
  const base = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0`
  const redirectUri = "http://localhost:8417/callback"
  const client = makeOAuthClient({
    auth: { kind: "pkce" },
    clientId,
    endpoints: { authorize: base + "/authorize", token: base + "/token" },
    localCallbackUri: redirectUri,
    redirectUri,
  })
  const permissions = ["Application.ReadWrite.All"]
  if (bootstrap) {
    permissions.push("Directory.Read.All", "AppRoleAssignment.ReadWrite.All")
  }
  const auth = yield* client.authorize(["offline_access", ...permissions])
  const credentials = yield* browserOAuth({
    callback: client.callback(auth),
    exchange: (input) => client.exchangeCallbackInput(input, auth),
    provider: "Microsoft Entra",
    url: auth.url,
  })
  for (const permission of permissions) {
    if (
      !Array.some(
        credentials.scopes,
        (s) => s === permission || s === "https://graph.microsoft.com/" + permission,
      )
    ) {
      return yield* AccessDenied.make({ message: `Missing delegated permission ${permission}.` })
    }
  }
  const graph = fromBearerToken({ bearerToken: credentials.access })
  if (bootstrap) {
    // Graph application-role grants require Privileged Role Administrator or Global Administrator.
    const context = yield* Layer.build(graph)
    const role = yield* listTransitiveMemberOfAsDirectoryRole
      .items({
        consistencyLevel: "eventual",
        count: true,
        select: ["roleTemplateId"],
      })
      .pipe(
        Stream.filter(
          (role) =>
            role.roleTemplateId === "e8611ab8-c189-46e8-94e1-60213ab1f814" ||
            role.roleTemplateId === "62e90394-69f5-4237-9190-012177145e10",
        ),
        Stream.runHead,
        Effect.provideContext(context),
      )
    if (Option.isNone(role)) {
      return yield* AccessDenied.make({
        message: "Activate Privileged Role Administrator before configuring GitHub.",
      })
    }
  }
  return graph
})

/** @internal */
export const management = (request: Login) => Layer.unwrap(login(request))

/** @internal */
export const githubActions = Layer.unwrap(
  Effect.gen(function* () {
    const { clientId, tenantId } = yield* Config.all({
      clientId: Config.schema(ClientId, "AZURE_CLIENT_ID"),
      tenantId: Config.schema(TenantId, "AZURE_TENANT_ID"),
    }).pipe(
      Effect.mapError(() => AccessDenied.make({ message: "Check AZURE_TENANT_ID and AZURE_CLIENT_ID." })),
    )
    const oidc = ConfigProvider.fromUnknown({ AZURE_OIDC_AUDIENCE: audience })
    const assertion = yield* detectOidcToken({ audience: "AZURE_OIDC_AUDIENCE", token: "OIDC_TOKEN" }).pipe(
      Effect.updateService(ConfigProvider.ConfigProvider, (fallback) =>
        ConfigProvider.orElse(oidc, fallback),
      ),
    )
    if (assertion?.platform !== "github-actions") {
      return yield* AccessDenied.make({ message: "Expected a GitHub Actions OIDC token for Entra." })
    }
    const azure = fromClientAssertion({ assertion: Effect.succeed(assertion.token), clientId, tenantId })
    const context = yield* Layer.build(azure)
    const credentials = yield* AzureCredentials.pipe(Effect.flatten, Effect.provideContext(context))
    return fromBearerToken({ bearerToken: yield* credentials.token(GRAPH_SCOPE) })
  }),
)

export * as Auth from "./Auth.ts"
