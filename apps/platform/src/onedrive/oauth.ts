import { Array as Arr, DateTime, Duration, Effect, Redacted, Schema, String as Str, pipe } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiError } from "effect/http-api"
import {
  AuthorizationResponseError,
  ClientSecretPost,
  ResponseBodyError,
  authorizationCodeGrantRequest,
  calculatePKCECodeChallenge,
  customFetch,
  generateRandomCodeVerifier,
  generateRandomState,
  processAuthorizationCodeResponse,
  processRefreshTokenResponse,
  refreshTokenGrantRequest,
  validateAuthResponse,
} from "oauth4webapi"

import { Origin } from "../auth/policy.ts"
import { countRequest } from "../library/budget.ts"
import { onedrive } from "../protocol/onedrive.ts"
import { issue } from "../sources/flow.ts"
import { load, rotate, type Link } from "../sources/links.ts"
import type { SourceSession, SourceAccount } from "../sources/session.ts"
import { sealed } from "../sources/vault.ts"
import { configured } from "./config.ts"

const issuer = "https://login.microsoftonline.com/consumers"

const server = {
  authorization_endpoint: issuer + "/oauth2/v2.0/authorize",
  issuer: issuer + "/v2.0",
  token_endpoint: issuer + "/oauth2/v2.0/token",
}

const callback = Origin.pipe(Effect.map((origin) => origin + onedrive.endpoints.callback.path))
const scope = "https://graph.microsoft.com/Files.Read offline_access"

export const begin = Effect.fn("OneDrive.begin")(function* (session: SourceSession) {
  const { clientId } = yield* configured
  const verifier = generateRandomCodeVerifier()
  const state = generateRandomState()
  const challenge = yield* Effect.promise(() => calculatePKCECodeChallenge(verifier))
  const url = new URL(server.authorization_endpoint)
  const redirect = yield* callback

  url.search = new URLSearchParams({
    client_id: clientId,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
    redirect_uri: redirect,
    response_mode: "query",
    response_type: "code",
    scope,
    state,
  }).toString()

  yield* issue(session, state, verifier)

  return { url: url.href }
})

const tokens = Schema.Struct({ access: Schema.NonEmptyString, refresh: Schema.NonEmptyString })
const credentials = sealed(tokens)
const validRefresh = Schema.is(tokens.fields.refresh)
const validLifetime = Schema.is(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1)))

type SourceIdentity = Pick<Link, "accountId" | "provider" | "id" | "externalId">

const context = (link: SourceIdentity) =>
  Arr.join(["credentials", link.provider, link.accountId, link.id, link.externalId], ":")

type Grant = { params: URLSearchParams; state: string; verifier: string } | { refresh: string }

const readOnly = (granted: string | undefined) => {
  if (granted === undefined) {
    return true
  }

  const permissions = pipe(
    granted,
    Str.toLowerCase,
    Str.split(" "),
    Arr.map(Str.replace("https://graph.microsoft.com/", "")),
  )

  return Arr.contains(permissions, "files.read") && !Arr.some(permissions, Str.startsWith("files.readwrite"))
}

const now = DateTime.now.pipe(Effect.map(DateTime.toEpochSeconds))
const refreshAhead = Duration.toSeconds("90 seconds")

export const exchange = Effect.fn("OneDrive.exchange")(function* (grant: Grant) {
  const { clientId, clientSecret } = yield* configured
  const client = { client_id: clientId }
  const authenticate = ClientSecretPost(Redacted.value(clientSecret))
  const url = yield* callback
  const transport = yield* FetchHttpClient.Fetch
  const issued = yield* now

  yield* countRequest

  const response = yield* Effect.tryPromise({
    catch: (error) =>
      error instanceof AuthorizationResponseError ||
      (error instanceof ResponseBodyError &&
        Arr.contains(["invalid_grant", "interaction_required", "consent_required"], error.error))
        ? HttpApiError.Forbidden.make({})
        : HttpApiError.ServiceUnavailable.make({}),
    try: (signal) => {
      const options = { [customFetch]: transport, signal }

      if ("refresh" in grant) {
        return refreshTokenGrantRequest(server, client, authenticate, grant.refresh, options).then(
          (response) => processRefreshTokenResponse(server, client, response),
        )
      }

      const params = validateAuthResponse(server, client, grant.params, grant.state)

      return authorizationCodeGrantRequest(
        server,
        client,
        authenticate,
        params,
        url,
        grant.verifier,
        options,
      ).then((response) => processAuthorizationCodeResponse(server, client, response))
    },
  }).pipe(
    Effect.timeoutOrElse({
      duration: "10 seconds",
      orElse: () => Effect.fail(HttpApiError.ServiceUnavailable.make({})),
    }),
  )

  const refresh = response.refresh_token ?? ("refresh" in grant ? grant.refresh : null)

  if (!validRefresh(refresh) || !validLifetime(response.expires_in) || !readOnly(response.scope)) {
    return yield* HttpApiError.Forbidden.make({})
  }

  const token = { access: response.access_token, refresh }
  const expiresAt = issued + Math.floor(response.expires_in)

  return { expiresAt, token }
})

export const encrypt = (link: SourceIdentity) => (token: typeof tokens.Type) =>
  credentials.seal(context(link), token)

const read = (link: Link) => credentials.open(context(link), link.credentials)

export const access = Effect.fn("OneDrive.access")(function* (
  session: SourceAccount,
  link: Link,
  force: boolean,
) {
  const saved = yield* read(link)
  const current = yield* now

  if (!force && link.expiresAt > current + refreshAhead) {
    return saved.access
  }

  const fresh = yield* exchange({ refresh: saved.refresh })
  const credentials = yield* encrypt(link)(fresh.token)

  if (yield* rotate(link, credentials, fresh.expiresAt)) {
    return fresh.token.access
  }

  const winner = yield* load(session)

  if (winner.id !== link.id) {
    return yield* HttpApiError.Conflict.make({})
  }

  return (yield* read(winner)).access
})
