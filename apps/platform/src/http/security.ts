import { Problem } from "@throwback/protocol/errors"
import { Authorization, BearerToken } from "@throwback/protocol/security"
import { Context, Effect, Layer, Redacted, Record } from "effect"
import { HttpServerRequest, HttpServerRespondable } from "effect/http"
import { HttpApiError } from "effect/http-api"

import { isCredential } from "../auth/bearer.ts"
import { contentType } from "../limits.ts"

type Limited = InstanceType<typeof Problem.RateLimited | typeof Problem.Unavailable>

export class TokenLimit extends Context.Service<TokenLimit, (id: string) => Effect.Effect<void, Limited>>()(
  "@throwback/platform/http/security/TokenLimit",
) {}

export const invalidToken = () =>
  Problem.InvalidToken.make({
    detail: "Send an OAuth access token or a personal access token in the Bearer authorization header.",
  })

const invalid = HttpApiError.BadRequestProblem.make({ detail: "Request validation failed" })

export const authorization = Layer.succeed(Authorization, {
  personalToken: (operation, { credential, endpoint }) =>
    Effect.gen(function* () {
      if (!credential.pipe(Redacted.value, isCredential)) {
        return yield* invalidToken()
      }

      const request = yield* HttpServerRequest.HttpServerRequest
      const params = yield* HttpServerRequest.ParsedSearchParams

      if (endpoint.query === undefined && !Record.isEmptyRecord(params)) {
        return yield* HttpServerRespondable.toResponse(invalid)
      }

      const payload = endpoint.payload.size > 0

      if (payload && contentType(request.headers["content-type"]) !== "application/json") {
        return yield* HttpServerRespondable.toResponse(Problem.UnsupportedMedia.make({}))
      }

      if (request.method !== "GET") {
        const result = yield* Effect.result(request.arrayBuffer)

        if (result._tag === "Failure") {
          const { reason } = result.failure

          return yield* HttpServerRespondable.toResponse(
            reason._tag === "RequestParseError" && reason.reason === "BodyTooLarge"
              ? Problem.TooLarge.make({})
              : invalid,
          )
        }

        if (!payload && result.success.byteLength > 0) {
          return yield* HttpServerRespondable.toResponse(invalid)
        }
      }

      return yield* Effect.provideService(operation, BearerToken, credential)
    }),
})
