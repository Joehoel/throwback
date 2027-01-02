import { expect } from "@effect/vitest"
import { Effect, Schema, String as Str } from "effect"

import { inOneWindow, it, origin, json, encode } from "./api.fixture.ts"
import { Health } from "./contract.ts"
import { decodeRow, databaseError } from "./data/database.ts"
import { createAccount } from "./data/sessions.fixture.ts"
import { library, authentication } from "./limits.ts"

it.live("reads the timestamp from the database bound to each request", ({ request }) =>
  Effect.gen(function* () {
    const response = yield* request("/api/health")

    expect(response.status).toBe(200)

    const body = yield* json(response)

    expect(Schema.is(Health)(body)).toBe(true)

    expect(response.headers.get("Cache-Control")).toBe("no-store")
  }),
)

it.live("reports an unavailable database without disclosing query errors", ({ db }) =>
  Effect.gen(function* () {
    const failure = yield* db`SELECT * FROM private_table`.pipe(databaseError, Effect.flip)

    expect(failure._tag).toBe("ServiceUnavailable")

    const serialized = yield* encode(failure)

    expect(serialized).not.toContain("private_table")
  }),
)

it.live("does not report a healthy connection for an empty query result", () =>
  Effect.gen(function* () {
    const failure = yield* decodeRow(Health)(null).pipe(Effect.flip)

    expect(failure._tag).toBe("ServiceUnavailable")
  }),
)

inOneWindow.live(
  "limits library traffic independently from login, including preview reads",
  ({ request, spendLibrary, withDatabase }) =>
    Effect.gen(function* () {
      const { cookie } = yield* createAccount("r")

      const headers = {
        "CF-Connecting-IP": "192.0.2.17",
        "Content-Type": "application/json",
        Cookie: cookie,
        Origin: origin,
      }

      const submit = { body: "{}", headers, method: "POST" }
      const preview = "/api/library/photos/" + Str.repeat("f", 32) + "/preview?revision=1"

      expect(
        (yield* request("/api/library/groups", {
          ...submit,
          headers: { ...headers, Origin: "https://other.example" },
        })).status,
      ).toBe(403)

      for (let i = 0; i < authentication.simple.limit + 1; i++) {
        expect((yield* request("/api/library/groups", submit)).status).toBe(400)
      }

      expect((yield* request("/api/auth/login/options", submit)).status).toBe(200)

      const remaining = library.simple.limit - authentication.simple.limit - 2

      yield* spendLibrary(headers["CF-Connecting-IP"], remaining)

      expect((yield* request(preview, { headers })).status).toBe(404)

      const limited = yield* request(preview, { headers })

      expect(limited.status).toBe(429)
      expect(limited.headers.get("Retry-After")).toBe("60")

      expect((yield* request("/api/onedrive/preview", submit)).status).toBe(429)

      expect((yield* request("/api/auth/login/options", submit)).status).toBe(200)

      expect((yield* request("/api/auth/logout", submit)).status).toBe(204)
    }).pipe(withDatabase),
)
