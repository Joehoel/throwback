import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api"

import { Assertion, CredentialId, Name, RequestOptions } from "./passkeys.ts"

export const Passkey = Schema.Struct({
  createdAt: Schema.Int,
  current: Schema.Boolean,
  id: CredentialId,
  lastUsedAt: Schema.NullOr(Schema.Int),
  name: Name,
})

export const Account = Schema.Struct({
  displayName: Name,
  otherSessions: Schema.Natural,
  passkeys: Schema.Array(Passkey),
})

export const Session = Schema.NullOr(Account)

export const authentication = HttpApiGroup.make("authentication").add(
  HttpApiEndpoint.post("options", "/api/auth/login/options", {
    error: [HttpApiError.ForbiddenNoContent, HttpApiError.ServiceUnavailableNoContent],
    payload: Schema.Struct({}),
    success: RequestOptions,
  }),
  HttpApiEndpoint.post("verify", "/api/auth/login/verify", {
    error: [HttpApiError.UnauthorizedNoContent, HttpApiError.ServiceUnavailableNoContent],
    payload: Assertion,
  }),
  HttpApiEndpoint.get("session", "/api/auth/session", {
    error: HttpApiError.ServiceUnavailableNoContent,
    success: Session,
  }),
  HttpApiEndpoint.post("logout", "/api/auth/logout", {
    error: HttpApiError.ServiceUnavailableNoContent,
    payload: Schema.Struct({}),
  }),
)
