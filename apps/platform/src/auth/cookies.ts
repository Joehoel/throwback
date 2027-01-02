import { type Duration, Effect } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder, HttpApiError, HttpApiSecurity } from "effect/http-api"

import { hash, isToken } from "./crypto.ts"
import { challengeLifetime, sessionLifetime } from "./policy.ts"

const cookie = { httpOnly: true, path: "/", sameSite: "lax", secure: true } as const

const secret = (key: string, maxAge: Duration.Duration) => {
  const security = HttpApiSecurity.apiKey({ in: "cookie", key })

  const read = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    const token = request.cookies[key]

    if (!isToken(token)) {
      return yield* HttpApiError.Unauthorized.make({})
    }

    return yield* hash(token)
  })

  const create = Effect.gen(function* () {
    const random = yield* SecureRandom.SecureRandom
    const token = yield* random.randomBytes(32).pipe(Effect.map(Base64Url.encode))
    const tokenHash = yield* hash(token)

    const send = HttpApiBuilder.securitySetCookie(security, token, {
      ...cookie,
      maxAge,
    })

    return { send, tokenHash }
  })

  const clear = HttpEffect.appendPreResponseHandler((_, response) =>
    response.pipe(HttpServerResponse.expireCookieUnsafe(key, cookie), Effect.succeed),
  )

  return { clear, create, read }
}

export const challengeCookie = secret("__Host-throwback-challenge", challengeLifetime)
export const takeChallengeCookie = challengeCookie.read.pipe(Effect.tap(challengeCookie.clear))
export const sessionCookie = secret("__Host-throwback-session", sessionLifetime)
export const consentCookie = secret("__Host-throwback-consent", challengeLifetime)
