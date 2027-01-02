import { expect, makeMethods } from "@effect/vitest"
import { Scope } from "@throwback/protocol/security"
import { Array as Arr, Effect, String as Str } from "effect"

import { json, origin } from "../api.fixture.ts"
import { resolveAccess } from "./access.ts"
import { oauthTest, tokens } from "./runtime.fixture.ts"

const it = makeMethods(oauthTest)
const path = "/api/v1/sources"
const missing = Str.repeat("c", 32)
const preview = "/api/v1/photos/" + missing + "/preview?revision=1"
const discovery = "/.well-known/oauth-protected-resource/api/v1"
const bearer = (value: string) => ({ headers: { Authorization: "Bearer " + value } })

it.beforeAll(({ database }) => database.runtime.ready)

it.live("advertises only the canonical library resource in the Bearer challenge", ({ request }) =>
  Effect.gen(function* () {
    const anonymous = yield* request(path)

    expect(anonymous.status).toBe(401)

    expect(anonymous.headers.get("WWW-Authenticate")).toContain(
      'resource_metadata="' + origin + discovery + '"',
    )

    expect(anonymous.headers.get("WWW-Authenticate")).not.toContain("error=")

    const bad = yield* request(path, bearer("invalid"))

    expect(bad.headers.get("WWW-Authenticate")).toContain('error="invalid_token"')

    const resource = yield* request(discovery)
    const details = yield* json(resource)

    expect(resource.headers.get("Access-Control-Allow-Origin")).toBe("*")

    expect(details).toMatchObject({
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      resource: origin + "/api/v1",
      scopes_supported: Scope.literals,
    })

    expect((yield* request(discovery, { method: "HEAD" })).status).toBe(200)
    expect((yield* request(discovery, { method: "POST" })).status).toBe(405)
    expect((yield* request(discovery + "/other")).status).toBe(404)
  }),
)

it.live(
  "accepts only an active API access token and narrows rights using both the token and the current connection",
  ({ client, database: { db, withDatabase }, grant, request }) =>
    Effect.gen(function* () {
      const { code, id, session } = yield* grant("a")
      const first = yield* client.exchange(code).pipe(Effect.flatMap(tokens))
      const auth = bearer(first.access_token)
      const sources = yield* request(path, auth)
      const data = yield* json(sources)

      expect(sources.status).toBe(200)
      expect(data).toEqual([])
      expect((yield* request(preview, auth)).status).toBe(404)
      expect((yield* request("/api/account/tokens", auth)).status).toBe(401)
      expect((yield* request(path, { headers: { Cookie: session } })).status).toBe(401)
      expect((yield* request(path, bearer(first.refresh_token))).status).toBe(401)
      expect((yield* request(path, bearer(code))).status).toBe(401)
      expect((yield* request(path, bearer(first.access_token + "x"))).status).toBe(401)

      const wrong = yield* client.token({
        grant_type: "refresh_token",
        refresh_token: first.refresh_token,
        resource: origin + "/mcp",
      })

      expect(wrong.status).toBe(400)

      const reduced = yield* client
        .token({
          grant_type: "refresh_token",
          refresh_token: first.refresh_token,
          scope: "library:read groups:write",
        })
        .pipe(Effect.flatMap(tokens))

      expect(reduced.scope).toBe("library:read")

      const current = bearer(reduced.access_token)

      expect((yield* request(path, current)).status).toBe(200)

      const denied = yield* request(preview, current)

      expect(denied.status).toBe(403)
      expect(denied.headers.get("WWW-Authenticate")).toContain('error="insufficient_scope"')

      expect(
        (yield* request("/api/v1/groups/" + missing + "?revision=1", { ...current, method: "DELETE" }))
          .status,
      ).toBe(403)

      yield* db`UPDATE oauth_connections SET scopes='["library:read"]' WHERE id=${id}`

      expect((yield* request(preview, auth)).status).toBe(403)

      yield* db`UPDATE oauth_connections SET grant_id='different' WHERE id=${id}`

      expect((yield* request(path, auth)).status).toBe(401)
      expect((yield* request(path, current)).status).toBe(401)
    }).pipe(withDatabase),
)

it.live(
  "rechecks account ownership, scopes and grant on every use of a resolved principal",
  ({ client, database: { db, withDatabase }, grant }) =>
    Effect.gen(function* () {
      const { accountId, code, id } = yield* grant("c")
      const { access_token } = yield* client.exchange(code).pipe(Effect.flatMap(tokens))
      const [userId, grantId] = Str.split(access_token, ":")
      const scope = ["library:read", "previews:read"]

      const { principal } = yield* resolveAccess(
        { clientId: client.id, expiresAt: 4_102_444_800, scope, userId },
        grantId,
      )

      const account = Effect.flatten(principal.account)
      const active = yield* account

      expect(active).toEqual([{ account_id: accountId }])

      yield* db`UPDATE oauth_connections SET scopes='["library:read"]' WHERE id=${id}`

      const narrowed = yield* account

      expect(narrowed).toEqual([])

      yield* db`UPDATE oauth_connections SET scopes='["library:read","previews:read"]',grant_id='replaced' WHERE id=${id}`

      const replaced = yield* account

      expect(replaced).toEqual([])

      yield* db`UPDATE oauth_connections SET grant_id=${grantId} WHERE id=${id}`

      const restored = yield* account

      expect(restored).toEqual(active)

      yield* db`DELETE FROM oauth_connections WHERE id=${id}`

      const revoked = yield* account

      expect(revoked).toEqual([])
    }).pipe(withDatabase),
)

it.live("rejects the original refresh token once a later renewal has settled", ({ client, grant, request }) =>
  Effect.gen(function* () {
    const { code } = yield* grant("b", ["library:read"])
    const first = yield* client.exchange(code).pipe(Effect.flatMap(tokens))
    const renew = (token: string) => client.token({ grant_type: "refresh_token", refresh_token: token })

    const replies = yield* Effect.all([renew(first.refresh_token), renew(first.refresh_token)], {
      concurrency: 2,
    })

    const issued = Arr.filter(replies, (response) => response.ok)

    expect(issued.length).toBeGreaterThan(0)

    const refreshed = yield* Effect.forEach(issued, tokens, { concurrency: 1 })
    const next = yield* Effect.forEach(refreshed, (token) => renew(token.refresh_token), { concurrency: 1 })
    const successors = Arr.filter(next, (response) => response.ok)

    expect(successors).toHaveLength(1)

    const current = yield* tokens(successors[0])

    expect((yield* request(path, bearer(current.access_token))).status).toBe(200)

    const replay = yield* renew(first.refresh_token)
    const error = yield* json(replay)

    expect(replay.status).toBe(400)
    expect(error).toMatchObject({ error: "invalid_grant" })
  }),
)
