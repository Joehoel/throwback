import type { RateLimit } from "@cloudflare/workers-types"
import { makeMethods } from "@effect/vitest"
import { Effect, Schema, String as Str } from "effect"

import { hash } from "./auth/crypto.ts"
import { databaseTest } from "./data/database.fixture.ts"
import { authentication, library } from "./limits.ts"
import { serve } from "./worker.ts"

export const origin = "https://throwback.test"

export const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

export const readBody = <S extends Schema.Decoder<unknown>>(schema: S) => {
  const decode = Schema.decodeUnknownEffect(schema)

  return (response: Pick<Response, "json">) =>
    Effect.promise(() => response.json()).pipe(Effect.flatMap(decode))
}

export const json = readBody(Schema.Json)

type Limits = { AUTH_LIMIT: RateLimit; LIBRARY_LIMIT: RateLimit }

export const apiTest = databaseTest
  .extend("limits", ({ runtime }) => runtime.getBindings<Limits>())
  .extend(
    "request",
    ({ db, limits: { AUTH_LIMIT, LIBRARY_LIMIT } }) =>
      (path: string, init?: RequestInit) =>
        serve(new Request(origin + path, init), {
          AUTH_LIMIT,
          AUTH_ORIGIN: origin,
          DB: db.config.db,
          LIBRARY_LIMIT,
        }),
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

const fixedWindow = (maximum: number) => {
  const counts = new Map<string, number>()

  return {
    limit: ({ delta = 1, key }) => {
      const count = counts.get(key) ?? 0

      const success = count < maximum

      if (success) {
        counts.set(key, count + delta)
      }

      return Promise.resolve({ success })
    },
  } satisfies RateLimit
}

export const inOneWindow = makeMethods(
  apiTest
    .extend("limits", () => ({
      AUTH_LIMIT: fixedWindow(authentication.simple.limit),
      LIBRARY_LIMIT: fixedWindow(library.simple.limit),
    }))
    .extend(
      "spendLibrary",
      ({ limits }) =>
        (key: string, delta: number) =>
          Effect.promise(() => limits.LIBRARY_LIMIT.limit({ delta, key })),
    ),
)
