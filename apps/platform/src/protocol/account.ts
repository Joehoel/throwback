import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api"

import { Connection } from "./oauth.ts"
import { Assertion, Attestation, CreationOptions, CredentialId, Name, RequestOptions } from "./passkeys.ts"
import { Passkey } from "./session.ts"

const sessionErrors = [HttpApiError.UnauthorizedNoContent, HttpApiError.ServiceUnavailableNoContent]
const error = [...sessionErrors, HttpApiError.ConflictNoContent]

const params = { id: CredentialId }

export const account = HttpApiGroup.make("account").add(
  HttpApiEndpoint.get("listConnections", "/api/account/connections", {
    error: sessionErrors,
    success: Schema.Array(Connection),
  }),
  HttpApiEndpoint.delete("revokeConnection", "/api/account/connections/:id", {
    error: sessionErrors,
    params: { id: Connection.fields.id },
  }),
  HttpApiEndpoint.get("listPasskeys", "/api/account/passkeys", {
    error: sessionErrors,
    success: Schema.Array(Passkey),
  }),
  HttpApiEndpoint.patch("rename", "/api/account", { error, payload: Schema.Struct({ displayName: Name }) }),
  HttpApiEndpoint.patch("renamePasskey", "/api/account/passkeys/:id", {
    error,
    params,
    payload: Schema.Struct({ name: Name }),
  }),
  HttpApiEndpoint.delete("removePasskey", "/api/account/passkeys/:id", { error, params }),
  HttpApiEndpoint.post("endOthers", "/api/account/sessions/revoke-others", {
    error,
    payload: Schema.Struct({}),
  }),
  HttpApiEndpoint.post("reauthenticate", "/api/account/passkeys/authorize/options", {
    error: [...error, HttpApiError.ForbiddenNoContent],
    payload: Schema.Struct({}),
    success: RequestOptions,
  }),
  HttpApiEndpoint.post("authorize", "/api/account/passkeys/authorize/verify", {
    error: [...error, HttpApiError.ForbiddenNoContent],
    payload: Assertion,
    success: CreationOptions,
  }),
  HttpApiEndpoint.post("addPasskey", "/api/account/passkeys", {
    error,
    payload: Schema.Struct({ credential: Attestation, name: Name }),
  }),
)
