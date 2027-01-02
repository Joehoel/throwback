import { HttpApiError } from "effect/http-api"

class InvalidToken extends HttpApiError.Problem<InvalidToken>()("InvalidToken", {
  status: 401,
  title: "A valid personal access token is required",
  type: "urn:throwback:invalid-token",
}) {}

class Forbidden extends HttpApiError.Problem<Forbidden>()("Forbidden", {
  status: 403,
  title: "Access denied",
  type: "urn:throwback:forbidden",
}) {}

class Missing extends HttpApiError.Problem<Missing>()("Missing", {
  status: 404,
  title: "Resource not found",
  type: "urn:throwback:missing",
}) {}

class Conflict extends HttpApiError.Problem<Conflict>()("Conflict", {
  status: 409,
  title: "The resource or request has changed",
  type: "urn:throwback:conflict",
}) {}

class TooLarge extends HttpApiError.Problem<TooLarge>()("TooLarge", {
  status: 413,
  title: "Request body too large",
  type: "urn:throwback:too-large",
}) {}

class UnsupportedMedia extends HttpApiError.Problem<UnsupportedMedia>()("UnsupportedMedia", {
  status: 415,
  title: "Expected application/json",
  type: "urn:throwback:unsupported-media",
}) {}

class RateLimited extends HttpApiError.Problem<RateLimited>()("RateLimited", {
  status: 429,
  title: "Too many requests",
  type: "urn:throwback:rate-limited",
}) {}

class Unavailable extends HttpApiError.Problem<Unavailable>()("Unavailable", {
  status: 503,
  title: "Service temporarily unavailable",
  type: "urn:throwback:unavailable",
}) {}

export const errors = [InvalidToken, Forbidden, Missing, Conflict, RateLimited, Unavailable] as const

export const bodyErrors = [TooLarge, UnsupportedMedia] as const

export const Problem = {
  Conflict,
  Forbidden,
  InvalidToken,
  Missing,
  RateLimited,
  TooLarge,
  Unavailable,
  UnsupportedMedia,
} as const
