import { OAuthAuthorizationServer } from "@cloudflare/workers-oauth-provider"
import type { KVNamespace } from "@cloudflare/workers-types"
import { oauthEndpoints, prefix } from "@throwback/protocol"
import { Effect } from "effect"

interface Bindings {
  AUTH_ORIGIN: string
  OAUTH_KV: KVNamespace
}

export const register = Effect.fn("OAuth.register")(function* (
  env: Bindings,
  name: string,
  redirect: string,
) {
  const server = new OAuthAuthorizationServer<Bindings>({
    authorizeEndpoint: oauthEndpoints.authorizationUrl,
    issuer: env.AUTH_ORIGIN,
    resources: [env.AUTH_ORIGIN + prefix],
  })

  const credentials = yield* Effect.promise(() =>
    server.getOAuthApi(env).createClient({
      clientName: name,
      redirectUris: [redirect],
      tokenEndpointAuthMethod: "client_secret_basic",
    }),
  )

  return Response.json(credentials)
})

export default {
  fetch: (_: Request, env: Bindings & { CLIENT_NAME: string; REDIRECT_URI: string }) =>
    Effect.runPromise(register(env, env.CLIENT_NAME, env.REDIRECT_URI)),
}
