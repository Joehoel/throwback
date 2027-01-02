import { expect, makeMethods } from "@effect/vitest"
import { Effect, Schema, String as Str } from "effect"
import { HttpServerRequest } from "effect/http"

import { json, origin, readBody } from "../api.fixture.ts"
import { Origin } from "../auth/policy.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { Connection } from "../protocol/oauth.ts"
import { revokeConnection } from "./connections.ts"
import { oauthTest, tokens } from "./runtime.fixture.ts"
import { OAuthStorage } from "./server.ts"

const path = "/api/account/connections"
const read = readBody(Schema.Array(Connection))
const headers = (cookie: string) => ({ "Content-Type": "application/json", Cookie: cookie, Origin: origin })

const it = makeMethods(
  oauthTest.extend("apps", ({ request }) => ({
    list: (session: string) => request(path, { headers: headers(session) }).pipe(Effect.flatMap(read)),
    revoke: (session: string, id: string) =>
      request(path + "/" + id, { headers: headers(session), method: "DELETE" }),
    sources: (token: string) => request("/api/v1/sources", { headers: { Authorization: "Bearer " + token } }),
  })),
)

it.beforeAll(({ database }) => database.runtime.ready)

it.live(
  "lets only the owner revoke a grant and stops current and future access immediately",
  ({ apps, client, database: { db, withDatabase }, grant, request }) =>
    Effect.gen(function* () {
      const other = yield* createAccount("b")
      const { code, id, session } = yield* grant("a", ["library:read"])
      const issued = yield* client.exchange(code).pipe(Effect.flatMap(tokens))

      expect((yield* request(path)).status).toBe(401)
      expect((yield* apps.revoke("", id)).status).toBe(401)

      expect(
        (yield* request(path + "/" + id, { headers: { Cookie: session }, method: "DELETE" })).status,
      ).toBe(403)

      const unrelated = yield* apps.list(other.cookie)

      expect(unrelated).toEqual([])
      expect((yield* apps.revoke(other.cookie, id)).status).toBe(204)

      const connections = yield* request(path, { headers: headers(session) }).pipe(Effect.flatMap(json))

      expect(connections).toEqual([
        {
          createdAt: expect.any(Number),
          expiresAt: expect.any(Number),
          id,
          lastUsedAt: null,
          name: "Executor",
          renewedAt: expect.any(Number),
          scopes: ["library:read"],
        },
      ])

      expect((yield* apps.sources(issued.access_token)).status).toBe(200)

      const [active] = yield* apps.list(session)

      expect(active.lastUsedAt).toBeGreaterThanOrEqual(active.createdAt)
      expect(active.expiresAt - active.renewedAt!).toBe(90 * 86_400)

      yield* db`UPDATE oauth_connections SET last_used_at=last_used_at-120 WHERE id=${id}`

      expect((yield* apps.sources(issued.access_token)).status).toBe(200)

      const [used] = yield* apps.list(session)

      expect(used.lastUsedAt).toBeGreaterThanOrEqual(active.lastUsedAt!)

      expect((yield* apps.revoke(session, id)).status).toBe(204)
      expect((yield* apps.revoke(session, id)).status).toBe(204)

      const remaining = yield* apps.list(session)

      expect(remaining).toEqual([])
      expect((yield* apps.sources(issued.access_token)).status).toBe(401)

      const refresh = yield* client.token({
        grant_type: "refresh_token",
        refresh_token: issued.refresh_token,
      })

      expect(refresh.status).toBe(400)

      const error = yield* json(refresh)

      expect(error).toMatchObject({ error: "invalid_grant" })
    }).pipe(withDatabase),
)

it.live("allows revocation while an authorization code is still in flight", ({ apps, client, grant }) =>
  Effect.gen(function* () {
    const { code, id, session } = yield* grant("c")
    const [pending] = yield* apps.list(session)

    expect(pending.renewedAt).toBeNull()
    expect((yield* apps.revoke(session, id)).status).toBe(204)
    expect((yield* client.exchange(code)).status).toBe(400)
  }),
)

it.live(
  "removes the connection only when the provider revokes the grant, never on a token hint alone",
  ({ apps, client, grant }) =>
    Effect.gen(function* () {
      const { code, session } = yield* grant("d")
      const issued = yield* client.exchange(code).pipe(Effect.flatMap(tokens))
      const revoke = (token: string) => client.token({ token, token_type_hint: "refresh_token" })
      const bad = Str.slice(issued.refresh_token, 0, -4) + "fake"

      expect((yield* revoke(bad)).status).toBe(200)
      expect((yield* apps.sources(issued.access_token)).status).toBe(200)
      expect((yield* revoke(issued.access_token)).status).toBe(200)

      const remaining = yield* apps.list(session)

      expect(remaining).toHaveLength(1)
      expect((yield* apps.sources(issued.access_token)).status).toBe(401)

      const next = yield* client
        .token({ grant_type: "refresh_token", refresh_token: issued.refresh_token })
        .pipe(Effect.flatMap(tokens))

      expect((yield* revoke(next.refresh_token)).status).toBe(200)

      const closed = yield* apps.list(session)

      expect(closed).toEqual([])
      expect((yield* apps.sources(next.access_token)).status).toBe(401)
    }),
)

it.live(
  "keeps the D1 revocation effective when the provider cannot clean up its stored tokens",
  ({ apps, client, database: { withDatabase }, grant }) =>
    Effect.gen(function* () {
      const { code, id, session } = yield* grant("f")
      const issued = yield* client.exchange(code).pipe(Effect.flatMap(tokens))
      const request = new Request(origin + path + "/" + id, { headers: headers(session), method: "DELETE" })

      yield* revokeConnection(id).pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
        Effect.provideService(OAuthStorage, undefined),
        Effect.provideService(Origin, origin),
      )

      expect((yield* apps.sources(issued.access_token)).status).toBe(401)

      const renewal = yield* client.token({
        grant_type: "refresh_token",
        refresh_token: issued.refresh_token,
      })

      expect(renewal.status).toBe(400)
    }).pipe(withDatabase),
)

it.live(
  "keeps authorized reads available if only the activity update fails",
  ({ apps, client, database: { db, withDatabase }, grant }) =>
    Effect.gen(function* () {
      const { code, id, session } = yield* grant("g")
      const issued = yield* client.exchange(code).pipe(Effect.flatMap(tokens))

      yield* db`CREATE TRIGGER unavailable_activity BEFORE UPDATE OF last_used_at ON oauth_connections
      BEGIN SELECT RAISE(FAIL,'busy'); END`

      expect((yield* apps.sources(issued.access_token)).status).toBe(200)

      const [active] = yield* apps.list(session)

      expect(active.lastUsedAt).toBeNull()
      expect((yield* apps.revoke(session, id)).status).toBe(204)
      expect((yield* apps.sources(issued.access_token)).status).toBe(401)
    }).pipe(
      Effect.ensuring(db`DROP TRIGGER IF EXISTS unavailable_activity`.pipe(Effect.orDie)),
      withDatabase,
    ),
)

it.live(
  "hides expired grants and refuses to renew them",
  ({ apps, client, database: { db, withDatabase }, grant }) =>
    Effect.gen(function* () {
      const { code, id, session } = yield* grant("e")
      const issued = yield* client.exchange(code).pipe(Effect.flatMap(tokens))

      yield* db`UPDATE oauth_connections SET created_at=unixepoch()-120,expires_at=unixepoch()-1 WHERE id=${id}`

      const visible = yield* apps.list(session)

      expect(visible).toEqual([])
      expect((yield* apps.sources(issued.access_token)).status).toBe(401)

      expect(
        (yield* client.token({ grant_type: "refresh_token", refresh_token: issued.refresh_token })).status,
      ).toBe(400)
    }).pipe(withDatabase),
)
