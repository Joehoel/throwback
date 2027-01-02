import { expect } from "@effect/vitest"
import { Effect, String as Str } from "effect"

import { it, origin, readBody, encode } from "../api.fixture.ts"
import { checkRows } from "../data/database.fixture.ts"
import { CreationOptions } from "../protocol/passkeys.ts"

const options = "/api/auth/register/options"
const verify = "/api/auth/register/verify"

const payload = {
  clientExtensionResults: {},
  id: "fake",
  rawId: "fake",
  response: { attestationObject: "AA", clientDataJSON: "AA" },
  type: "public-key",
}

it.live(
  "only starts a discoverable, user-verified registration with a valid invitation",
  ({ invitation, post, withDatabase }) =>
    Effect.gen(function* () {
      const response = yield* post(options, { displayName: "Ada", invitation })

      const cookie = response.headers.get("Set-Cookie")

      expect(response.status).toBe(200)
      expect(response.headers.get("Cache-Control")).toBe("no-store")
      expect(cookie).toMatch(/^__Host-throwback-challenge=[a-zA-Z0-9_-]{43};/)
      expect(cookie).toContain("HttpOnly")
      expect(cookie).toContain("Secure")
      expect(cookie).toContain("SameSite=Lax")
      expect(cookie).toContain("Path=/")
      expect(cookie).toContain("Max-Age=300")
      expect(cookie).not.toContain("Domain=")

      const body = yield* readBody(CreationOptions)(response)

      expect(body.rp.id).toBe("throwback.test")
      expect(body.user.name).toBe("Ada")
      expect(body.user.id).toHaveLength(43)
      expect(body.challenge).toHaveLength(43)
      expect(body.user.id).not.toBe(body.challenge)

      const serialized = yield* encode(body)

      expect(serialized).not.toContain(invitation)

      yield* checkRows("accounts", 0)

      yield* checkRows("auth_challenges", 1)
    }).pipe(withDatabase),
)

it.live(
  "does not create challenges for unknown or expired invitations",
  ({ db, invitation, post, withDatabase }) =>
    Effect.gen(function* () {
      const invalid = yield* post(options, { displayName: "Ada", invitation: Str.repeat("a", 32) })

      expect(invalid.status).toBe(403)
      expect(invalid.headers.has("Set-Cookie")).toBe(false)

      yield* db`UPDATE invitations SET expires_at = unixepoch()`

      const expired = yield* post(options, { displayName: "Ada", invitation })

      expect(expired.status).toBe(403)

      yield* checkRows("auth_challenges", 0)
    }).pipe(withDatabase),
)

it.live(
  "requires a fresh challenge from the same browser and consumes it on failed verification",
  ({ invitation, post, withDatabase }) =>
    Effect.gen(function* () {
      const response = yield* post(options, { displayName: "Ada", invitation })

      const cookie = Str.split(response.headers.get("Set-Cookie") ?? "", ";")[0]

      const wrongBrowser = yield* post(verify, payload)

      expect(wrongBrowser.status).toBe(401)
      expect(wrongBrowser.headers.has("Set-Cookie")).toBe(false)

      yield* checkRows("auth_challenges", 1)

      const failed = yield* post(verify, payload, cookie)

      expect(failed.status).toBe(401)
      expect(failed.headers.get("Set-Cookie")).toContain("__Host-throwback-challenge=;")

      const failureBody = yield* Effect.promise(() => failed.text())

      expect(failureBody).toBe("")

      yield* checkRows("auth_challenges", 0)

      expect((yield* post(verify, payload, cookie)).status).toBe(401)

      expect((yield* post(options, { displayName: "Ada", invitation })).status).toBe(200)

      yield* checkRows("accounts", 0)

      yield* checkRows("sessions", 0)
    }).pipe(withDatabase),
)

it.live(
  "rejects foreign or missing origins, non-JSON and invalid or oversized payloads",
  ({ invitation, post, request, withDatabase }) =>
    Effect.gen(function* () {
      const body = yield* encode({ displayName: "Ada", invitation })

      for (const headers of [new Headers({ Origin: "https://other.example" }), new Headers()]) {
        headers.set("Content-Type", "application/json")

        const response = yield* request(options, {
          body,
          headers,
          method: "POST",
        })

        expect(response.status).toBe(403)
      }

      expect((yield* request(options, { body, headers: { Origin: origin }, method: "POST" })).status).toBe(
        415,
      )

      for (const displayName of ["", " a", Str.repeat("x", 65), "not\nok"]) {
        const response = yield* post(options, { displayName, invitation })

        expect(response.status).toBe(400)

        const responseBody = yield* Effect.promise(() => response.text())

        expect(responseBody).toBe("")
      }

      expect(
        (yield* post(options, { displayName: "Ada", extra: Str.repeat("x", 65_536), invitation })).status,
      ).toBe(413)

      yield* checkRows("auth_challenges", 0)
    }).pipe(withDatabase),
)
