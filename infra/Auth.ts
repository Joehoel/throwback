import { fromToken } from "@alchemy.run/github"
import { Credentials as AzureCredentials, fromClientAssertion } from "@distilled.cloud/azure/Credentials"
import { DEFAULT_AUTHORITY_HOST, GRAPH_SCOPE, fromBearerToken } from "@distilled.cloud/microsoft/Credentials"
import { listTransitiveMemberOfAsDirectoryRole } from "@distilled.cloud/microsoft/graph/me"
import { browserOAuth } from "alchemy/Auth/BrowserOAuth"
import { makeOAuthClient } from "alchemy/Auth/OAuthFlow"
import { detectOidcToken } from "alchemy/Auth/OidcToken"
import { Config, ConfigProvider, Effect, Layer, Option, Schema, Stream } from "effect"

import { Graph } from "./entra/Graph.ts"
import { ClientId, TenantId } from "./entra/Ids.ts"

class AccessDenied extends Schema.TaggedError<AccessDenied, { readonly brand: unique symbol }>()(
  "Auth.AccessDenied",
  { message: Schema.String },
) {}

const github = Config.Redacted("GITHUB_TOKEN").pipe(
  Effect.mapBoth({
    onFailure: () =>
      AccessDenied.make({ message: "Set GITHUB_TOKEN for the selected repository before running setup." }),
    onSuccess: fromToken,
  }),
)

export const audience = "api://AzureADTokenExchange"

const callbackPort = Config.Port("THROWBACK_CALLBACK_PORT").pipe(
  Config.withDefault(8417),
  Effect.mapError(() =>
    AccessDenied.make({ message: "Set THROWBACK_CALLBACK_PORT to a port from 1 to 65535." }),
  ),
)

interface Login {
  readonly bootstrap: boolean
  readonly clientId: ClientId
  readonly tenantId: TenantId
}

const login = Effect.fn("Entra.login")(function* ({ bootstrap, clientId, tenantId }: Login) {
  const base = `${DEFAULT_AUTHORITY_HOST}/${tenantId}/oauth2/v2.0`
  const port = yield* callbackPort
  const redirectUri = `http://localhost:${port}/callback`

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

  const { scopes } = credentials

  for (const permission of permissions) {
    const granted = scopes.includes(permission) || scopes.includes(Graph.scopePrefix + permission)

    if (!granted) {
      return yield* AccessDenied.make({ message: `Missing delegated permission ${permission}.` })
    }
  }

  const graph = fromBearerToken({ bearerToken: credentials.access })

  if (bootstrap) {
    const context = yield* Layer.build(graph)

    const role = yield* listTransitiveMemberOfAsDirectoryRole
      .items({
        consistencyLevel: "eventual",
        count: true,
        select: ["roleTemplateId"],
      })
      .pipe(
        Stream.filter((role) => Graph.isBootstrapRole(role.roleTemplateId)),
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

const management = (request: Login) => Layer.unwrap(login(request))

const githubActions = Layer.unwrap(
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

/** @stability unstable */
export const Auth = { AccessDenied, github, githubActions, management }
