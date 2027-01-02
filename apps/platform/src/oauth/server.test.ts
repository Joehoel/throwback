import { expect, makeMethods } from "@effect/vitest"
import { Effect, Schema, String as Str } from "effect"

import { json, origin, readBody } from "../api.fixture.ts"
import { hash } from "../auth/crypto.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { exchange } from "./exchange.ts"
import { oauthTest } from "./runtime.fixture.ts"

const authorize = "/oauth/authorize?"
const readRedirect = readBody(Schema.Struct({ redirectTo: Schema.String }))

const tokens = readBody(
  Schema.Struct({
    access_token: Schema.NonEmptyString,
    expires_in: Schema.Int,
    refresh_token: Schema.NonEmptyString,
    scope: Schema.String,
  }),
)

const it = makeMethods(
  oauthTest.extend(
    "grant",
    ({ client, database: { db, withDatabase }, request }) =>
      (letter: string) =>
        Effect.gen(function* () {
          const { accountId } = yield* createAccount(letter)
          const id = Str.repeat(letter, 32)

          yield* db`INSERT INTO oauth_connections (id,account_id,client_id,name,scopes,expires_at)
      VALUES (${id},${accountId},${client.id},'Executor','["library:read","previews:read"]',unixepoch()+300)`

          const result = yield* request("/fixture/" + id + "?" + client.params.toString()).pipe(
            Effect.flatMap(readRedirect),
          )

          const code = new URL(result.redirectTo).searchParams.get("code") ?? ""

          return { accountId, code, id }
        }).pipe(withDatabase),
  ),
)

it.beforeAll(({ database }) => database.runtime.ready)

it.live("publishes the issuer, supported scopes and grants without exposing registration", ({ request }) =>
  Effect.gen(function* () {
    const response = yield* request("/.well-known/oauth-authorization-server")
    const metadata = yield* json(response)

    expect(metadata).toMatchObject({
      authorization_endpoint: origin + "/oauth/authorize",
      code_challenge_methods_supported: ["S256"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      issuer: origin,
      protected_resources: [origin + "/api/v1"],
      revocation_endpoint: origin + "/oauth/token",
      token_endpoint: origin + "/oauth/token",
    })

    expect(metadata).not.toHaveProperty("registration_endpoint")
    expect((yield* request("/oauth/register")).status).toBe(404)
    expect((yield* request("/oauth/token", { body: "{}", method: "POST" })).status).toBe(400)
    expect((yield* request("/api/account/tokens", { body: "{}", method: "POST" })).status).toBe(403)
  }),
)

it.live(
  "binds the request to this browser and never redirects to untrusted callbacks",
  ({ client, database: { db, withDatabase }, request }) =>
    Effect.gen(function* () {
      const path = authorize + client.params.toString()
      const result = yield* request(path)

      expect(result.status).toBe(303)
      expect(result.headers.get("Location")).toMatch(/^\/connect\/[0-9a-f]{32}$/)
      expect(result.headers.get("Set-Cookie")).toMatch(/^__Host-throwback-consent=.+HttpOnly/)
      expect(result.headers.get("Cache-Control")).toBe("no-store")

      const cookie = Str.split(result.headers.get("Set-Cookie") ?? "", ";")[0]
      const token = Str.replace(cookie, "__Host-throwback-consent=", "")
      const digest = yield* hash(token).pipe(withDatabase)
      const pendingId = Str.replace(result.headers.get("Location") ?? "", "/connect/", "")

      const [bound] =
        yield* db`SELECT 1 FROM oauth_requests WHERE id = ${pendingId} AND browser_hash = ${digest}`

      expect(bound).toBeDefined()

      const mismatch = new URLSearchParams(client.params)

      mismatch.set("redirect_uri", "https://other.test/callback")

      for (const invalid of [
        authorize + mismatch.toString(),
        path + "&state=other",
        path + "&client_id=unknown",
      ]) {
        const rejected = yield* request(invalid)

        expect(rejected.status).toBe(400)
        expect(rejected.headers.has("Location")).toBe(false)

        const message = yield* Effect.promise(() => rejected.text())

        expect(message).toBe("Ongeldig verzoek om toegang.")
      }
    }),
)

it.live(
  "requires S256 even for confidential clients and rejects unknown scopes or resources",
  ({ client, request }) =>
    Effect.gen(function* () {
      for (const [field, value, error] of [
        ["code_challenge", "", "invalid_request"],
        ["code_challenge_method", "plain", "invalid_request"],
        ["resource", "https://other.test/", "invalid_target"],
        ["scope", "library:read admin", "invalid_scope"],
        ["scope", "metadata:write", "invalid_scope"],
      ]) {
        const params = new URLSearchParams(client.params)

        params.set(field, value)

        const rejected = yield* request(authorize + params.toString())
        const location = new URL(rejected.headers.get("Location") ?? "https://missing.test")

        expect(location.origin + location.pathname).toBe(client.callback)
        expect(location.searchParams.get("error")).toBe(error)
        expect(location.searchParams.get("state")).toBe("opaqueState")
        expect(location.searchParams.get("iss")).toBe(origin)
      }
    }),
)

it.live(
  "rotates short-lived credentials and checks the live D1 connection on renewal",
  ({ client, database: { db, withDatabase }, grant }) =>
    Effect.gen(function* () {
      const { accountId, code, id } = yield* grant("d")
      const issued = yield* client.exchange(code)
      const first = yield* tokens(issued)

      expect(first.expires_in).toBe(900)
      expect(first.access_token).not.toContain(accountId)
      expect(first.scope).toBe("library:read previews:read")

      const refresh = (token: string) => client.token({ grant_type: "refresh_token", refresh_token: token })
      const second = yield* refresh(first.refresh_token).pipe(Effect.flatMap(tokens))

      expect(second.refresh_token).not.toBe(first.refresh_token)

      yield* db`DELETE FROM oauth_connections WHERE id=${id}`

      const revoked = yield* refresh(second.refresh_token)

      expect(revoked.status).toBe(400)

      const error = yield* json(revoked)

      expect(error).toMatchObject({ error: "invalid_grant" })
    }).pipe(withDatabase),
)

it.live("rejects a wrong verifier and a replayed authorization code", ({ client, grant }) =>
  Effect.gen(function* () {
    const { code } = yield* grant("e")
    const invalid = yield* client.exchange(code, Str.repeat("x", 43))

    expect(invalid.status).toBe(400)

    const success = yield* client.exchange(code)

    expect(success.status).toBe(200)
    expect(success.headers.get("Cache-Control")).toContain("no-store")

    const replay = yield* client.exchange(code)

    expect(replay.status).toBe(400)
  }),
)

it.live(
  "commits once after KV succeeds, keeps a failed write retryable, and enforces idle expiry",
  ({ client, database: { db, withDatabase }, grant }) =>
    Effect.gen(function* () {
      const { id } = yield* grant("f")
      const event = { clientId: client.id, grantId: "grant-1", grantType: "authorization_code", userId: id }
      const first = yield* exchange

      yield* first.prepare(event)

      yield* first.finish(new Response(null, { status: 429 }))

      const retry = yield* exchange
      const parallel = yield* exchange

      yield* retry.prepare(event)

      yield* parallel.prepare(event)

      yield* retry.finish(new Response())

      const duplicate = yield* Effect.flip(parallel.finish(new Response()))

      expect(duplicate).toBe("invalid_grant")

      const [active] =
        yield* db`SELECT 1 FROM oauth_connections WHERE id=${id} AND expires_at = renewed_at + 7776000`

      expect(active).toBeDefined()

      yield* db`UPDATE oauth_connections SET created_at=unixepoch()-100,expires_at=unixepoch()+20 WHERE id=${id}`

      const renew = yield* exchange
      const refresh = { ...event, grantType: "refresh_token" }

      yield* renew.prepare(refresh)

      yield* renew.finish(new Response())

      const [extended] =
        yield* db`SELECT 1 FROM oauth_connections WHERE id=${id} AND expires_at > unixepoch()+7775900`

      expect(extended).toBeDefined()

      yield* db`UPDATE oauth_connections SET expires_at=unixepoch() WHERE id=${id}`

      const expired = yield* Effect.flip(renew.prepare(refresh))

      expect(expired).toBe("invalid_grant")
    }).pipe(withDatabase),
)
