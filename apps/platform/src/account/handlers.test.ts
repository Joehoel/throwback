import { expect } from "@effect/vitest"
import { Effect, String as Str } from "effect"

import { it, origin, json } from "../api.fixture.ts"
import { checkRows, firstRow } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"

const headers = (cookie: string) => ({ "Content-Type": "application/json", Cookie: cookie, Origin: origin })

it.live(
  "scopes profile and passkey changes to the authenticated user",
  ({ patch, post, request, withDatabase }) =>
    Effect.gen(function* () {
      const a = yield* createAccount("a")

      const b = yield* createAccount("b")

      const key = "/api/account/passkeys/" + a.id

      expect((yield* patch("/api/account", { displayName: "Ada" }, "")).status).toBe(401)

      expect((yield* patch("/api/account", { displayName: "Ada" }, a.cookie)).status).toBe(204)

      expect((yield* patch(key, { name: "Laptop" }, a.cookie)).status).toBe(204)

      expect((yield* patch(key, { name: "Other" }, b.cookie)).status).toBe(409)

      expect((yield* request(key, { headers: headers(b.cookie), method: "DELETE" })).status).toBe(409)

      expect((yield* request(key, { headers: headers(a.cookie), method: "DELETE" })).status).toBe(409)

      expect((yield* post("/api/account/sessions/revoke-others", {}, a.cookie)).status).toBe(204)

      const account = yield* request("/api/auth/session", { headers: headers(a.cookie) })

      const other = yield* request("/api/auth/session", { headers: headers(b.cookie) })

      const profile = yield* json(account)

      expect(profile).toMatchObject({
        displayName: "Ada",
        passkeys: [{ id: a.id, name: "Laptop" }],
      })

      const otherProfile = yield* json(other)

      expect(otherProfile).toMatchObject({
        displayName: "User b",
        passkeys: [{ id: b.id, name: "Phone" }],
      })
    }).pipe(withDatabase),
)

it.live(
  "distinguishes an unreadable account from a missing session during reauthentication",
  ({ db, post, withDatabase }) =>
    Effect.gen(function* () {
      const user = yield* createAccount("a")

      const path = "/api/account/passkeys/authorize/options"

      yield* db`UPDATE accounts SET display_name = ${"private\nname"} WHERE id = ${user.accountId}`

      const response = yield* post(path, {}, user.cookie)

      expect(response.status).toBe(503)

      const body = yield* Effect.promise(() => response.text())

      expect(body).toBe("")

      yield* db`DELETE FROM sessions WHERE token_hash = ${user.sessionHash}`

      expect((yield* post(path, {}, user.cookie)).status).toBe(401)

      yield* checkRows("auth_challenges", 0)
    }).pipe(withDatabase),
)

it.live(
  "requires a fresh assertion of an existing key from this session before adding a passkey",
  ({ post, withDatabase }) =>
    Effect.gen(function* () {
      const a = yield* createAccount("a")

      const b = yield* createAccount("b")

      const path = "/api/account/passkeys"

      const start = yield* post(path + "/authorize/options", {}, a.cookie)

      expect(start.status).toBe(200)

      const options = yield* json(start)

      expect(options).toMatchObject({ allowCredentials: [{ id: a.id, type: "public-key" }] })

      const challenge = Str.split(start.headers.get("Set-Cookie") ?? "", ";")[0]

      const assertion = {
        clientExtensionResults: {},
        id: a.id,
        rawId: a.id,
        response: { authenticatorData: "AA", clientDataJSON: "AA", signature: "AA" },
        type: "public-key",
      }

      const input = {
        credential: { ...assertion, response: { attestationObject: "AA", clientDataJSON: "AA" } },
        name: "Laptop",
      }

      const create = yield* post(path, input, a.cookie + "; " + challenge)

      const other = yield* post(path + "/authorize/verify", assertion, b.cookie + "; " + challenge)

      expect(create.status).toBe(401)
      expect(create.headers.get("Set-Cookie")).toContain("__Host-throwback-challenge=;")
      expect(other.status).toBe(401)
      expect(other.headers.has("Set-Cookie")).toBe(false)

      yield* checkRows("auth_challenges", 1)

      const invalid = yield* post(path + "/authorize/verify", assertion, a.cookie + "; " + challenge)

      expect(invalid.status).toBe(401)
      expect(invalid.headers.has("Set-Cookie")).toBe(false)

      yield* checkRows("auth_challenges", 0)

      yield* checkRows("passkeys", 2)
    }).pipe(withDatabase),
)

it.live("manages passkeys with long authenticator identifiers", ({ db, patch, withDatabase }) =>
  Effect.gen(function* () {
    const { accountId, cookie } = yield* createAccount("a")

    const id = Str.repeat("c", 1364)

    yield* db`INSERT INTO passkeys (credential_id, account_id, public_key, counter, name)
    VALUES (${id}, ${accountId}, randomblob(32), 0, 'Security key')`

    const response = yield* patch("/api/account/passkeys/" + id, { name: "USB" }, cookie)

    expect(response.status).toBe(204)

    const stored = yield* firstRow(db`SELECT name FROM passkeys WHERE credential_id=${id}`)

    expect(stored).toEqual({ name: "USB" })
  }).pipe(withDatabase),
)

it.live("only lists the current user's passkey metadata", ({ request, withDatabase }) =>
  Effect.gen(function* () {
    const { cookie, id } = yield* createAccount("a")

    yield* createAccount("b")

    const path = "/api/account/passkeys"

    expect((yield* request(path)).status).toBe(401)

    const response = yield* request(path, { headers: headers(cookie) })

    const passkeys = yield* json(response)

    expect(passkeys).toEqual([
      { createdAt: expect.any(Number), current: true, id, lastUsedAt: null, name: "Phone" },
    ])
  }).pipe(withDatabase),
)
