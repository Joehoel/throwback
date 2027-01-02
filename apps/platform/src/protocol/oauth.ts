import { oauthEndpoints } from "@throwback/protocol"
import { id } from "@throwback/protocol/photo"
import { GrantedScopes } from "@throwback/protocol/security"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api"

import { Assertion, Name, RequestOptions } from "./passkeys.ts"

export const RequestId = id

export const Consent = Schema.Struct({
  account: Name,
  host: Schema.NonEmptyString,
  name: Name,
  scopes: GrantedScopes,
})

export const Connection = Schema.Struct({
  createdAt: Schema.Int,
  expiresAt: Schema.Int,
  id,
  lastUsedAt: Schema.NullOr(Schema.Int),
  name: Name,
  renewedAt: Schema.NullOr(Schema.Int),
  scopes: GrantedScopes,
})

export const Choice = Schema.Struct({ scopes: GrantedScopes })
export const Redirect = Schema.Struct({ redirectTo: Schema.NonEmptyString })

const error = [
  HttpApiError.UnauthorizedNoContent,
  HttpApiError.GoneNoContent,
  HttpApiError.ServiceUnavailableNoContent,
]

const params = { id }
const empty = Schema.Struct({})

export const oauth = HttpApiGroup.make("oauth").add(
  HttpApiEndpoint.get("authorize", oauthEndpoints.authorizationUrl),
  HttpApiEndpoint.post("open", "/api/oauth/requests/:id/open", {
    error,
    params,
    payload: empty,
    success: Consent,
  }),
  HttpApiEndpoint.post("options", "/api/oauth/requests/:id/options", {
    error,
    params,
    payload: Choice,
    success: RequestOptions,
  }),
  HttpApiEndpoint.post("approve", "/api/oauth/requests/:id/approve", {
    error: [...error, HttpApiError.ConflictNoContent],
    params,
    payload: Assertion,
    success: Redirect,
  }),
  HttpApiEndpoint.post("deny", "/api/oauth/requests/:id/deny", {
    error,
    params,
    payload: empty,
    success: Redirect,
  }),
)
