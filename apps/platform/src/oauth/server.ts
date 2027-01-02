import type { ExecutionContext, KVNamespace } from "@cloudflare/workers-types"
import { oauthEndpoints, prefix } from "@throwback/protocol"
import { Scope } from "@throwback/protocol/security"
import { Context, Duration, Effect, String as Str } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiError } from "effect/http-api"

import { Origin } from "../auth/policy.ts"
import { oauth } from "../protocol/oauth.ts"
import { exchange, lifetime } from "./exchange.ts"

export class OAuthStorage extends Context.Service<OAuthStorage, KVNamespace | undefined>()(
  "@throwback/platform/oauth/server/OAuthStorage",
) {}

export const sdk = Effect.promise(() => import("@cloudflare/workers-oauth-provider"))

export const metadataPath = "/.well-known/oauth-authorization-server"
export const tokenPath = oauthEndpoints.tokenUrl

const failure = (status: number, error: string) =>
  Response.json({ error }, { headers: { "Cache-Control": "no-store" }, status })

const tokenStorage = (kv: KVNamespace, revoke: (id: string, grantId: string) => Promise<void>) =>
  ({
    delete: (key) => {
      const [kind, id, grantId] = Str.split(key, ":")

      if (kind === "grant" && id !== undefined && grantId !== undefined) {
        return revoke(id, grantId).then(() => kv.delete(key))
      }

      return kv.delete(key)
    },
    get: kv.get.bind(kv),
    getWithMetadata: kv.getWithMetadata.bind(kv),
    list: kv.list.bind(kv),
    put: kv.put.bind(kv),
  }) satisfies KVNamespace

export const issuer = Effect.gen(function* () {
  const kv = yield* OAuthStorage

  if (kv === undefined) {
    return yield* HttpApiError.ServiceUnavailable.make({})
  }

  const { OAuthAuthorizationServer, OAuthError } = yield* sdk
  const origin = yield* Origin
  const resource = origin + prefix
  const env = { OAUTH_KV: kv }
  const { finish, prepare, revoke } = yield* exchange
  const context = yield* Effect.context<never>()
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
    tokenExchangeCallback: (options) =>
      prepare(options).pipe(
        Effect.mapError(
          (code) =>
            new OAuthError(
              code,
              code === "invalid_grant"
                ? { description: "Connection expired or revoked" }
                : { description: "Storage unavailable", statusCode: 503 },
            ),
        ),
        run,
      ),
  })

  const fetch = (request: Request, ctx?: ExecutionContext) =>
    Effect.tryPromise({
      catch: () => "temporarily_unavailable" as const,
      try: () =>
        server.fetch(request, { OAUTH_KV: tokenStorage(kv, (id, grantId) => run(revoke(id, grantId))) }, ctx),
    }).pipe(Effect.flatMap(finish))

  const validate = (token: string) =>
    Effect.tryPromise({
      catch: () => HttpApiError.ServiceUnavailable.make({}),
      try: () => server.validateToken<unknown>(resource, token, env),
    })

  return { api: server.getOAuthApi(env), fetch, validate }
})

const bounded = (request: Request) =>
  request.method === "POST"
    ? HttpServerRequest.fromWeb(request).arrayBuffer.pipe(
        Effect.mapBoth({
          onFailure: () => "invalid_request" as const,
          onSuccess: (body) => new Request(request.url, { body, headers: request.headers, method: "POST" }),
        }),
      )
    : Effect.succeed(request)

export const protocol = Effect.fn("OAuth.protocol")(
  function* (request: Request, ctx?: ExecutionContext) {
    const server = yield* issuer
    const input = yield* bounded(request)

    return yield* server.fetch(input, ctx)
  },
  Effect.match({
    onFailure: (error) => {
      if (error === "invalid_grant" || error === "invalid_request") {
        return failure(400, error)
      }

      return failure(503, "temporarily_unavailable")
    },
    onSuccess: (response) => response,
  }),
)
