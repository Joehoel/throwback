import { OAuthAuthorizationServer } from "@cloudflare/workers-oauth-provider"
import type { ExecutionContext } from "@cloudflare/workers-types"
import { Effect } from "effect"

import worker from "../worker.ts"

type Bindings = Parameters<typeof worker.fetch>[1]

const client = Effect.fnUntraced(function* (env: Bindings) {
  const origin = env.AUTH_ORIGIN

  const server = new OAuthAuthorizationServer<Bindings>({
    authorizeEndpoint: "/oauth/authorize",
    issuer: origin,
    resources: [origin + "/api/v1"],
  })

  const created = yield* Effect.promise(() =>
    server.getOAuthApi(env).createClient({
      clientName: "Executor",
      redirectUris: ["https://client.test/callback"],
      tokenEndpointAuthMethod: "client_secret_basic",
    }),
  )

  return Response.json(created)
})

export default {
  fetch: (request: Request, env: Bindings, ctx: ExecutionContext) =>
    new URL(request.url).pathname === "/fixture/client"
      ? Effect.runPromise(client(env))
      : worker.fetch(request, env, ctx),
}
