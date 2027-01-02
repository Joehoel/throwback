import type { TokenExchangeCallbackOptions } from "@cloudflare/workers-oauth-provider"
import type { ExecutionContext, KVNamespace } from "@cloudflare/workers-types"
import { prefix } from "@throwback/protocol"
import { Scope } from "@throwback/protocol/security"
import { Context, Duration, Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiError } from "effect/http-api"
import { SqlClient } from "effect/sql/SqlClient"

import { Origin } from "../auth/policy.ts"
import { oauth } from "../protocol/oauth.ts"

export class OAuthStorage extends Context.Service<OAuthStorage, KVNamespace | undefined>()(
  "@throwback/platform/oauth/server/OAuthStorage",
) {}

export const sdk = Effect.promise(() => import("@cloudflare/workers-oauth-provider"))

export const metadataPath = "/.well-known/oauth-authorization-server"
export const tokenPath = "/oauth/token"

const lifetime = Duration.toSeconds(Duration.days(90))

const exchange = Effect.fn("OAuth.exchange")(function* ({
  clientId,
  grantId,
  grantType,
  userId,
}: TokenExchangeCallbackOptions) {
  const { GrantType, OAuthError } = yield* sdk
  const sql = yield* SqlClient

  const expected =
    grantType === GrantType.AUTHORIZATION_CODE ? sql`grant_id IS NULL` : sql`grant_id = ${grantId}`

  const [active] = yield* sql`UPDATE oauth_connections SET grant_id = ${grantId}, renewed_at = unixepoch(),
    expires_at = unixepoch() + ${lifetime}
    WHERE id = ${userId} AND client_id = ${clientId} AND expires_at > unixepoch() AND ${expected}
    RETURNING 1`.pipe(
    Effect.mapError(
      () =>
        new OAuthError("temporarily_unavailable", { description: "Storage unavailable", statusCode: 503 }),
    ),
  )

  if (active === undefined) {
    return yield* Effect.fail(
      new OAuthError("invalid_grant", { description: "Connection expired or revoked" }),
    )
  }
})

export const issuer = Effect.gen(function* () {
  const kv = yield* OAuthStorage

  if (kv === undefined) {
    return yield* HttpApiError.ServiceUnavailable.make({})
  }

  const { OAuthAuthorizationServer } = yield* sdk
  const origin = yield* Origin
  const resource = origin + prefix
  const env = { OAUTH_KV: kv }
  const context = yield* Effect.context<SqlClient>()
  const run = Effect.runPromiseWith(context)

  const server = new OAuthAuthorizationServer<typeof env>({
    accessTokenTTL: Duration.toSeconds(Duration.minutes(15)),
    authorizeEndpoint: oauth.endpoints.authorize.path,
    issuer: origin,
    refreshTokenIdleTTL: lifetime,
    refreshTokenTTL: lifetime,
    resources: [resource],
    scopesSupported: [...Scope.literals],
    tokenEndpoint: tokenPath,
    tokenExchangeCallback: (options) => run(exchange(options)),
  })

  return {
    api: server.getOAuthApi(env),
    fetch: (request: Request, ctx?: ExecutionContext) => server.fetch(request, env, ctx),
  }
})

const failure = (status: number, error: string) =>
  Response.json({ error }, { headers: { "Cache-Control": "no-store" }, status })

export const protocol = Effect.fn("OAuth.protocol")(
  function* (request: Request, ctx?: ExecutionContext) {
    const server = yield* issuer
    let input = request

    if (request.method === "POST") {
      const body = yield* Effect.result(HttpServerRequest.fromWeb(request).arrayBuffer)

      if (body._tag === "Failure") {
        return failure(400, "invalid_request")
      }

      input = new Request(request.url, { body: body.success, headers: request.headers, method: "POST" })
    }

    return yield* Effect.tryPromise({
      catch: () => HttpApiError.ServiceUnavailable.make({}),
      try: () => server.fetch(input, ctx),
    })
  },
  Effect.orElseSucceed(() => failure(503, "temporarily_unavailable")),
)
