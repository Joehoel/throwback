import { OAuthAuthorizationServer } from "@cloudflare/workers-oauth-provider"
import type { ExecutionContext } from "@cloudflare/workers-types"
import { Effect, String as Str } from "effect"

import worker from "../worker.ts"

type Bindings = Parameters<typeof worker.fetch>[1]

const client = Effect.fnUntraced(function* (request: Request, env: Bindings) {
  const origin = env.AUTH_ORIGIN

  const server = new OAuthAuthorizationServer<Bindings>({
    authorizeEndpoint: "/oauth/authorize",
    issuer: origin,
    resources: [origin + "/api/v1"],
  })

  const api = server.getOAuthApi(env)
  const url = new URL(request.url)

  if (url.pathname === "/fixture/client") {
    const created = yield* Effect.promise(() =>
      api.createClient({
        clientName: "Executor",
        redirectUris: ["https://client.test/callback"],
        tokenEndpointAuthMethod: "client_secret_basic",
      }),
    )

    return Response.json(created)
  }

  const info = yield* Effect.promise(() =>
    api.parseAuthRequest(new Request(origin + "/oauth/authorize" + url.search)),
  )

  const userId = Str.slice(url.pathname, "/fixture/".length)

  const result = yield* Effect.promise(() =>
    api.completeAuthorization({ metadata: {}, props: {}, request: info, scope: info.scope, userId }),
  )

  return Response.json(result)
})

export default {
  fetch: (request: Request, env: Bindings, ctx: ExecutionContext) =>
    Str.startsWith(new URL(request.url).pathname, "/fixture/")
      ? Effect.runPromise(client(request, env))
      : worker.fetch(request, env, ctx),
}
