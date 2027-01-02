import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api"

import { Attestation, CreationOptions, Name } from "./passkeys.ts"

export const RegistrationRequest = Schema.Struct({
  displayName: Name,
  invitation: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{32}$/)),
})

export const registration = HttpApiGroup.make("registration").add(
  HttpApiEndpoint.post("options", "/api/auth/register/options", {
    error: [HttpApiError.ForbiddenNoContent, HttpApiError.ServiceUnavailableNoContent],
    payload: RegistrationRequest,
    success: CreationOptions,
  }),
  HttpApiEndpoint.post("verify", "/api/auth/register/verify", {
    error: [
      HttpApiError.UnauthorizedNoContent,
      HttpApiError.ConflictNoContent,
      HttpApiError.ServiceUnavailableNoContent,
    ],
    payload: Attestation,
  }),
)
