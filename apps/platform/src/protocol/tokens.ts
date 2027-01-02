import { id } from "@throwback/protocol/photo"
import { Scope } from "@throwback/protocol/security"
import { Array as Arr, Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api"

import { Assertion, Name, RequestOptions } from "./passkeys.ts"

export { Scope } from "@throwback/protocol/security"

const scopes = Schema.Array(Scope).check(
  Schema.isUnique(),
  Schema.makeFilter((values) => Arr.contains(values, "library:read")),
)

export const TokenRequest = Schema.Struct({ days: Schema.Literals([7, 30, 90]), name: Name, scopes })

export const PersonalToken = Schema.Struct({
  createdAt: Schema.Int,
  expiresAt: Schema.Int,
  id,
  name: Name,
  scopes,
})

export const secret = Schema.String.check(Schema.isPattern(/^tb_[A-Za-z0-9_-]{43}$/))

export const IssuedToken = Schema.Struct({
  secret: Schema.RedactedFromValue(secret),
  token: PersonalToken,
})

const error = [
  HttpApiError.UnauthorizedNoContent,
  HttpApiError.ConflictNoContent,
  HttpApiError.ServiceUnavailableNoContent,
]

const path = "/api/account/tokens"

export const tokens = HttpApiGroup.make("tokens").add(
  HttpApiEndpoint.get("list", path, { error, success: Schema.Array(PersonalToken) }),
  HttpApiEndpoint.post("options", "/api/account/tokens/options", {
    error,
    payload: TokenRequest,
    success: RequestOptions,
  }),
  HttpApiEndpoint.post("issue", path, {
    error,
    payload: Assertion,
    success: IssuedToken.pipe(HttpApiSchema.status(201)),
  }),
  HttpApiEndpoint.delete("revoke", "/api/account/tokens/:id", { error, params: { id } }),
)
