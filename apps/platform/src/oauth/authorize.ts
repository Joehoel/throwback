import { Duration, Effect, Schema } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { SqlClient } from "effect/sql/SqlClient"

import { consentCookie } from "../auth/cookies.ts"
import { isToken } from "../auth/crypto.ts"
import { challengeLifetime, Origin } from "../auth/policy.ts"
import { api } from "../contract.ts"
import { databaseError, decodeRow } from "../data/database.ts"
import { PersonalToken } from "../protocol/tokens.ts"
import { issuer, sdk } from "./server.ts"

const redirect = (url: string) =>
  HttpServerResponse.redirect(url, { headers: { "Referrer-Policy": "no-referrer" }, status: 303 })

const invalid = HttpServerResponse.text("Ongeldig verzoek om toegang.", { status: 400 })
const validScopes = Schema.is(PersonalToken.fields.scopes)
const decodeRequest = decodeRow(Schema.Struct({ id: Schema.NonEmptyString }))

const inspect = Effect.fn("OAuth.inspect")(function* (url: string) {
  const server = yield* issuer
  const { AuthorizationError, authorizationErrorRedirect } = yield* sdk
  const request = new Request(url)
  const params = new URL(url).searchParams

  if (url.length > 8192 || new Set(params.keys()).size !== params.size) {
    return yield* Effect.fail(invalid)
  }

  const info = yield* Effect.tryPromise({
    catch: (error) =>
      error instanceof AuthorizationError
        ? error.redirectTo === undefined
          ? invalid
          : redirect(error.redirectTo)
        : HttpApiError.ServiceUnavailable.make({}),
    try: () => server.api.parseAuthRequest(request),
  })

  if (info.state === "" || !isToken(info.codeChallenge) || info.codeChallengeMethod !== "S256") {
    return yield* Effect.fail(redirect(authorizationErrorRedirect(info, "invalid_request")))
  }

  if (!validScopes(info.scope)) {
    return yield* Effect.fail(redirect(authorizationErrorRedirect(info, "invalid_scope")))
  }
})

const begin = Effect.fn("OAuth.begin")(
  function* (path: string) {
    const origin = yield* Origin
    const url = new URL(path, origin).href

    yield* inspect(url)

    const sql = yield* SqlClient
    const { send, tokenHash } = yield* consentCookie.create

    const [, [pending]] = yield* sql
      .batch([
        sql`DELETE FROM oauth_requests WHERE expires_at <= unixepoch()`,
        sql`INSERT INTO oauth_requests (browser_hash, url, expires_at)
      VALUES (${tokenHash}, ${url}, unixepoch()+${Duration.toSeconds(challengeLifetime)}) RETURNING id`,
      ])
      .pipe(databaseError)

    const { id } = yield* decodeRequest(pending)

    yield* send

    return redirect("/connect/" + id)
  },
  Effect.match({
    onFailure: (error) =>
      HttpServerResponse.isHttpServerResponse(error) ? error : HttpServerResponse.empty({ status: 503 }),
    onSuccess: (response) => response,
  }),
)

export const oauthHandlers = HttpApiBuilder.group(api, "oauth", (routes) =>
  routes.handleRaw("authorize", ({ request }) => begin(request.url)),
)
