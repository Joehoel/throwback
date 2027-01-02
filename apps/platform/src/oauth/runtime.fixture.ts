import { test } from "@effect/vitest"
import { Effect, Schema, String as Str } from "effect"
import { Miniflare } from "miniflare"
import { calculatePKCECodeChallenge, generateRandomCodeVerifier } from "oauth4webapi"

import { assertion, signed } from "../account/assertion.fixture.ts"
import { encode, origin, readBody } from "../api.fixture.ts"
import { migrate, singleText } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { Consent, RequestId, Redirect } from "../protocol/oauth.ts"
import { platformBundle } from "../worker.fixture.ts"

export const tokens = readBody(
  Schema.Struct({
    access_token: Schema.NonEmptyString,
    expires_in: Schema.Int,
    refresh_token: Schema.NonEmptyString,
    scope: Schema.String,
  }),
)

const readClient = readBody(
  Schema.Struct({ clientId: Schema.NonEmptyString, clientSecret: Schema.NonEmptyString }),
)

const readConsent = readBody(Consent)
export const readRedirect = readBody(Redirect)
const requestId = Schema.decodeUnknownEffect(RequestId)

const cookie = (response: { headers: Pick<Headers, "get"> }) =>
  Str.split(response.headers.get("Set-Cookie") ?? "", ";")[0]

export const oauthTest = test
  .extend("config", { scope: "file" }, () => Effect.runPromise(platformBundle("/oauth/client.fixture.ts")))
  .extend("runtime", { scope: "file" }, ({ config }, { onCleanup }) => {
    const env = { ...config.env, AUTH_ORIGIN: { type: "text", value: origin } } as const
    const runtime = new Miniflare({ cf: false, workers: [{ config: { ...config, env } }] })

    onCleanup(() => runtime.dispose())

    return runtime
  })
  .extend("database", { scope: "file" }, ({ runtime }, { onCleanup }) =>
    migrate({ onCleanup, runtime }).pipe(
      Effect.map((database) => ({ ...database, runtime })),
      Effect.runPromise,
    ),
  )
  .extend(
    "request",
    ({ database: { runtime } }) =>
      (path: string, init: Parameters<typeof runtime.dispatchFetch>[1] = {}) =>
        Effect.promise(() => runtime.dispatchFetch(origin + path, { ...init, redirect: "manual" })),
  )
  .extend("client", ({ request }) =>
    Effect.gen(function* () {
      const client = yield* request("/fixture/client").pipe(Effect.flatMap(readClient))
      const verifier = yield* Effect.sync(generateRandomCodeVerifier)
      const challenge = yield* Effect.promise(() => calculatePKCECodeChallenge(verifier))
      const callback = "https://client.test/callback"
      const resource = origin + "/api/v1"

      const params = new URLSearchParams({
        client_id: client.clientId,
        code_challenge: challenge,
        code_challenge_method: "S256",
        redirect_uri: callback,
        resource,
        response_type: "code",
        scope: "library:read previews:read",
        state: "opaqueState",
      })

      const token = (values: Record<string, string>, credentials = client) =>
        request("/oauth/token", {
          body: new URLSearchParams(values).toString(),
          headers: {
            Authorization: "Basic " + btoa(credentials.clientId + ":" + credentials.clientSecret),
            "Content-Type": "application/x-www-form-urlencoded",
          },
          method: "POST",
        })

      return {
        callback,
        exchange: (code: string, options?: { codeVerifier?: string; credentials?: typeof client }) =>
          token(
            {
              code,
              code_verifier: options?.codeVerifier ?? verifier,
              grant_type: "authorization_code",
              redirect_uri: params.get("redirect_uri") ?? callback,
              resource,
            },
            options?.credentials,
          ),
        id: client.clientId,
        params,
        resource,
        token,
      }
    }).pipe(Effect.runPromise),
  )
  .extend("post", ({ client, request }) =>
    Effect.fnUntraced(function* (path: string, payload: unknown, cookies: string) {
      const body = yield* encode(payload)

      return yield* request(path, {
        body,
        headers: {
          "CF-Connecting-IP": client.id,
          "Content-Type": "application/json",
          Cookie: cookies,
          Origin: origin,
        },
        method: "POST",
      })
    }),
  )
  .extend("start", ({ client, post, request }) =>
    Effect.fnUntraced(function* (session: string) {
      const response = yield* request("/oauth/authorize?" + client.params.toString(), {
        headers: { "CF-Connecting-IP": client.id },
      })

      const id = yield* requestId(Str.replace(response.headers.get("Location") ?? "", "/connect/", ""))
      const browser = cookie(response)
      const path = "/api/oauth/requests/" + id + "/"
      const cookies = session + "; " + browser

      const send = (step: string, payload: unknown = {}, headers = cookies) =>
        post(path + step, payload, headers)

      const sign = Effect.fnUntraced(function* (credential: string, scopes: ReadonlyArray<string>) {
        const options = yield* send("options", { scopes })
        const proof = yield* assertion(credential, options).pipe(signed)

        const headers = cookies + "; " + cookie(options)

        return { approve: () => send("approve", proof, headers), headers, proof }
      })

      return { browser, cookies, id, send, sign }
    }),
  )
  .extend(
    "grant",
    ({ database: { db, withDatabase }, start }) =>
      (letter: string, selection?: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const account = yield* createAccount(letter)
          const { send, sign } = yield* start(account.cookie)
          const consent = yield* send("open").pipe(Effect.flatMap(readConsent))
          const { approve } = yield* sign(account.id, selection ?? consent.scopes)
          const { redirectTo } = yield* approve().pipe(Effect.flatMap(readRedirect))

          const id = yield* singleText(
            db`SELECT id FROM oauth_connections WHERE account_id=${account.accountId}`,
          )

          const code = new URL(redirectTo).searchParams.get("code") ?? ""

          return { accountId: account.accountId, code, id, session: account.cookie }
        }).pipe(withDatabase),
  )
