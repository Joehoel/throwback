import { test } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Miniflare } from "miniflare"
import { calculatePKCECodeChallenge, generateRandomCodeVerifier } from "oauth4webapi"

import { origin, readBody } from "../api.fixture.ts"
import { migrate } from "../data/database.fixture.ts"
import { platformBundle } from "../worker.fixture.ts"

const readClient = readBody(
  Schema.Struct({ clientId: Schema.NonEmptyString, clientSecret: Schema.NonEmptyString }),
)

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

      const token = (values: Record<string, string>) =>
        request("/oauth/token", {
          body: new URLSearchParams(values).toString(),
          headers: {
            Authorization: "Basic " + btoa(client.clientId + ":" + client.clientSecret),
            "Content-Type": "application/x-www-form-urlencoded",
          },
          method: "POST",
        })

      return {
        callback,
        exchange: (code: string, codeVerifier = verifier) =>
          token({
            code,
            code_verifier: codeVerifier,
            grant_type: "authorization_code",
            redirect_uri: callback,
            resource,
          }),
        id: client.clientId,
        params,
        resource,
        token,
      }
    }).pipe(Effect.runPromise),
  )
