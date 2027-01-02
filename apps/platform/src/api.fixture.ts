import type { RateLimit } from "@cloudflare/workers-types"
import { makeMethods } from "@effect/vitest"
import { Effect, Schema, String as Str } from "effect"

import { hash } from "./auth/crypto.ts"
import { databaseTest } from "./data/database.fixture.ts"
import { serve } from "./worker.ts"

export const origin = "https://throwback.test"

export const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

export const readBody = <S extends Schema.Decoder<unknown>>(schema: S) => {
  const decode = Schema.decodeUnknownEffect(schema)

  return (response: Pick<Response, "json">) =>
    Effect.promise(() => response.json()).pipe(Effect.flatMap(decode))
}

export const json = readBody(Schema.Json)

export const apiTest = databaseTest
  .extend("request", ({ db, runtime }) =>
    Effect.promise(() =>
      runtime.getBindings<{
        AUTH_LIMIT: RateLimit
        LIBRARY_LIMIT: RateLimit
      }>(),
    ).pipe(
      Effect.map(
        ({ AUTH_LIMIT, LIBRARY_LIMIT }) =>
          (path: string, init?: RequestInit) =>
            serve(new Request(origin + path, init), {
              AUTH_LIMIT,
              AUTH_ORIGIN: origin,
              DB: db.config.db,
              LIBRARY_LIMIT,
            }),
      ),
      Effect.runPromise,
    ),
  )
  .extend(
    "submit",
    ({ request }) =>
      (method: "PATCH" | "POST") =>
        Effect.fnUntraced(function* (path: string, payload: unknown, cookie = "") {
          const body = yield* encode(payload)

          return yield* request(path, {
            body,
            headers: { "Content-Type": "application/json", Cookie: cookie, Origin: origin },
            method,
          })
        }),
  )
  .extend("post", ({ submit }) => submit("POST"))
  .extend("patch", ({ submit }) => submit("PATCH"))
  .extend("invitation", ({ db, withDatabase }) =>
    Effect.gen(function* () {
      const code = Str.repeat("i", 32)
      const digest = yield* hash(code)

      yield* db`INSERT INTO invitations (token_hash, expires_at) VALUES (${digest}, unixepoch() + 60)`

      return code
    }).pipe(withDatabase, Effect.runPromise),
  )

export const it = makeMethods(apiTest)
