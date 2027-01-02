import type { RateLimit } from "@cloudflare/workers-types"
import { Problem } from "@throwback/protocol/errors"
import { Effect, String as Str } from "effect"
import { HttpServerRespondable, HttpServerResponse } from "effect/http"
import { HttpApiError } from "effect/http-api"

import { challenge } from "../oauth/resource.ts"

export const enforce = Effect.fn("Api.enforce")(function* (binding: RateLimit, key: string) {
  const { success } = yield* Effect.tryPromise({
    catch: () => Problem.Unavailable.make({}),
    try: () => binding.limit({ key }),
  })

  if (!success) {
    return yield* Problem.RateLimited.make({})
  }
})

export const problem = (error: HttpServerRespondable.Respondable) =>
  HttpServerRespondable.toResponse(error).pipe(Effect.map((response) => HttpServerResponse.toWeb(response)))

const fallback = (status: number) => {
  switch (status) {
    case 400:
      return HttpApiError.BadRequestProblem.make({})
    case 404:
      return Problem.Missing.make({})
    case 413:
      return Problem.TooLarge.make({})
    case 415:
      return Problem.UnsupportedMedia.make({})
    default:
      return HttpApiError.InternalServerErrorProblem.make({})
  }
}

export const publicResponse = Effect.fn("Api.respond")(function* (
  response: Response,
  { origin, supplied }: { origin: string; supplied: boolean },
) {
  const validated =
    response.ok || Str.startsWith(response.headers.get("Content-Type") ?? "", "application/problem+json")
      ? response
      : yield* problem(fallback(response.status))

  const { status } = validated
  const headers = new Headers(validated.headers)

  headers.set("Cache-Control", "no-store")

  headers.set("X-Content-Type-Options", "nosniff")

  if (Str.startsWith(headers.get("Content-Type") ?? "", "text/html")) {
    headers.set("Referrer-Policy", "no-referrer")

    headers.set(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; font-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
  }

  if (status === 401) {
    headers.set("WWW-Authenticate", challenge(origin) + (supplied ? ', error="invalid_token"' : ""))
  }

  if (status === 403) {
    headers.set("WWW-Authenticate", challenge(origin) + ', error="insufficient_scope"')
  }

  if ((status === 429 || status === 503) && !headers.has("Retry-After")) {
    headers.set("Retry-After", "60")
  }

  return new Response(validated.body, { headers, status })
})
