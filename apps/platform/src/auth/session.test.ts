import { expect } from "@effect/vitest"
import { Effect } from "effect"

import { inOneWindow, it, origin, json } from "../api.fixture.ts"
import { checkRows } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { authentication } from "../limits.ts"

const session = "/api/auth/session"
const options = "/api/auth/login/options"

it.live("offers discoverable sign-in without disclosing any account identifiers", ({ post, withDatabase }) =>
  Effect.gen(function* () {
    yield* createAccount("a")

    const response = yield* post(options, {})

    expect(response.status).toBe(200)

    const loginOptions = yield* json(response)

    expect(loginOptions).toEqual({
      allowCredentials: [],
      challenge: expect.stringMatching(/^[a-zA-Z0-9_-]{43}$/),
      rpId: "throwback.test",
      timeout: 300_000,
      userVerification: "required",
    })
  }).pipe(withDatabase),
)

it.live(
  "restores only the account for the current session, then revokes it on logout",
  ({ post, request, withDatabase }) =>
    Effect.gen(function* () {
      const { cookie } = yield* createAccount("a")

      yield* createAccount("b")

      const read = request(session, { headers: { Cookie: cookie } }).pipe(Effect.flatMap(json))

      const guest = yield* request(session).pipe(Effect.flatMap(json))

      expect(guest).toBeNull()

      const active = yield* read

      expect(active).toEqual({
        displayName: "User a",
        otherSessions: 0,
        passkeys: [
          { createdAt: expect.any(Number), current: true, id: "key-a", lastUsedAt: null, name: "Phone" },
        ],
      })

      const response = yield* post("/api/auth/logout", {}, cookie)

      expect(response.status).toBe(204)
      expect(response.headers.getSetCookie()).toHaveLength(2)
      expect(response.headers.get("Set-Cookie")).toContain("__Host-throwback-session=")

      const signedOut = yield* read

      expect(signedOut).toBeNull()

      expect((yield* post("/api/auth/logout", {}, cookie)).status).toBe(204)

      yield* checkRows("sessions", 1)
    }).pipe(withDatabase),
)

it.live(
  "rejects expired sessions before cleanup, and cleans them up on the next sign-in",
  ({ db, post, request, withDatabase }) =>
    Effect.gen(function* () {
      const { cookie } = yield* createAccount("a")

      yield* db`UPDATE sessions SET created_at=unixepoch()-120, expires_at=unixepoch()`

      const response = yield* request(session, { headers: { Cookie: cookie } })

      const account = yield* json(response)

      expect(account).toBeNull()

      expect(response.headers.get("Set-Cookie")).toContain("__Host-throwback-session=")

      yield* post(options, {})

      yield* checkRows("sessions", 0)
    }).pipe(withDatabase),
)

inOneWindow.live("limits repeated authentication requests without blocking logout", ({ request }) =>
  Effect.gen(function* () {
    const init = {
      body: "{}",
      headers: { "CF-Connecting-IP": "192.0.2.1", "Content-Type": "application/json", Origin: origin },
      method: "POST",
    }

    for (let i = 0; i < authentication.simple.limit; i++) {
      expect((yield* request("/api/auth/register/options", init)).status).not.toBe(429)
    }

    const limited = yield* request(options, init)

    expect(limited.status).toBe(429)
    expect(limited.headers.get("Retry-After")).toBe("60")

    expect((yield* request("/api/auth/logout", init)).status).toBe(204)
  }),
)
