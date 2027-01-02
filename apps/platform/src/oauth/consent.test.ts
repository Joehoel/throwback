import { expect, makeMethods } from "@effect/vitest"
import { Effect, String as Str } from "effect"

import { assertion, signed } from "../account/assertion.fixture.ts"
import { json, origin } from "../api.fixture.ts"
import { checkRows } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { oauthTest, readRedirect } from "./runtime.fixture.ts"

const it = makeMethods(oauthTest)
const base = ["library:read"]
const tokens = "/api/account/tokens"

it.beforeAll(({ database }) => database.runtime.ready)

it.live(
  "binds the displayed client and account to the browser and the signed selection",
  ({ client, database: { withDatabase }, start }) =>
    Effect.gen(function* () {
      const a = yield* createAccount("a")
      const b = yield* createAccount("b")
      const { browser, send, sign } = yield* start(a.cookie)

      expect((yield* send("open", {}, a.cookie)).status).toBe(410)
      expect((yield* send("open", {}, browser)).status).toBe(401)
      expect((yield* send("options", { scopes: base })).status).toBe(410)

      const result = yield* send("open").pipe(Effect.flatMap(json))

      expect(result).toEqual({
        account: "User a",
        host: "client.test",
        name: "Executor",
        scopes: ["library:read", "previews:read"],
      })

      expect((yield* send("open", {}, b.cookie + "; " + browser)).status).toBe(410)
      expect((yield* send("options", { scopes: ["library:read", "metadata:write"] })).status).toBe(410)
      expect((yield* send("options", { scopes: ["previews:read"] })).status).toBe(400)

      const { approve } = yield* sign(a.id, base)
      const resultUrl = yield* approve().pipe(Effect.flatMap(readRedirect))
      const url = new URL(resultUrl.redirectTo)

      expect(url.origin + url.pathname).toBe(client.callback)
      expect(url.searchParams.get("state")).toBe("opaqueState")
      expect(url.searchParams.get("iss")).toBe(origin)
      expect((yield* approve()).status).toBe(410)

      const exchanged = yield* client.exchange(url.searchParams.get("code") ?? "").pipe(Effect.flatMap(json))

      expect(exchanged).toMatchObject({ scope: "library:read" })
    }).pipe(withDatabase),
)

it.live(
  "denies without a passkey and consumes the request before returning to the client",
  ({ client, database: { withDatabase }, start }) =>
    Effect.gen(function* () {
      const a = yield* createAccount("c")
      const { send, sign } = yield* start(a.cookie)

      yield* send("open")

      const { approve } = yield* sign(a.id, base)
      const { redirectTo } = yield* send("deny").pipe(Effect.flatMap(readRedirect))
      const redirect = new URL(redirectTo)

      expect(redirect.origin + redirect.pathname).toBe(client.callback)
      expect(redirect.searchParams.get("error")).toBe("access_denied")
      expect(redirect.searchParams.has("code")).toBe(false)
      expect(redirect.searchParams.get("state")).toBe("opaqueState")
      expect(redirect.searchParams.get("iss")).toBe(origin)
      expect((yield* send("deny")).status).toBe(410)
      expect((yield* approve()).status).toBe(410)
    }).pipe(withDatabase),
)

it.live(
  "rejects expired requests and forbids moving a signed choice between tabs or token types",
  ({ database: { db, withDatabase }, post, start }) =>
    Effect.gen(function* () {
      const a = yield* createAccount("d")
      const first = yield* start(a.cookie)
      const other = yield* start(a.cookie)

      yield* first.send("open")

      yield* other.send("open")

      const signedChoice = yield* first.sign(a.id, base)

      expect((yield* post(tokens, signedChoice.proof, signedChoice.headers)).status).toBe(401)

      yield* checkRows("personal_tokens", 0)

      const challenge = yield* post(
        tokens + "/options",
        { days: 30, name: "Personal", scopes: base },
        a.cookie,
      )

      const pat = yield* assertion(a.id, challenge).pipe(signed)
      const cookie = Str.split(challenge.headers.get("Set-Cookie") ?? "", ";")[0]

      expect((yield* first.send("approve", pat, first.cookies + "; " + cookie)).status).toBe(401)

      const wrong = yield* first.sign(a.id, base)
      const switched = Str.replace(wrong.headers, first.browser, other.browser)

      expect((yield* other.send("approve", wrong.proof, switched)).status).toBe(401)

      const expired = yield* first.sign(a.id, base)

      yield* db`UPDATE oauth_requests SET expires_at=unixepoch() WHERE id=${first.id}`

      expect((yield* expired.approve()).status).toBe(410)
      expect((yield* first.send("open")).status).toBe(410)

      const rows = yield* db`SELECT 1 FROM oauth_connections WHERE account_id=${a.accountId}`

      expect(rows).toEqual([])
    }).pipe(withDatabase),
)

it.live(
  "commits either approval or denial, never both, even when requests arrive together",
  ({ database: { db, withDatabase }, start }) =>
    Effect.gen(function* () {
      const a = yield* createAccount("g")
      const { send, sign } = yield* start(a.cookie)

      yield* send("open")

      const { approve } = yield* sign(a.id, base)
      const [approved, denied] = yield* Effect.all([approve(), send("deny")], { concurrency: 2 })

      expect([approved.status, denied.status]).toContain(200)
      expect([approved.status, denied.status]).toContain(410)

      const rows = yield* db`SELECT 1 FROM oauth_connections WHERE account_id=${a.accountId}`

      expect(rows).toHaveLength(approved.status === 200 ? 1 : 0)
    }).pipe(withDatabase),
)

it.live(
  "keeps the request open after a failed passkey and reports a full account without consuming a passkey",
  ({ database: { db, withDatabase }, start }) =>
    Effect.gen(function* () {
      const a = yield* createAccount("h")
      const { send, sign } = yield* start(a.cookie)

      yield* send("open")

      const { approve: invalid } = yield* sign(a.id, base)

      yield* db`DELETE FROM token_challenges WHERE session_hash=${a.sessionHash}`

      expect((yield* invalid()).status).toBe(401)

      yield* db`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<20)
      INSERT INTO oauth_connections (account_id,client_id,name,scopes,expires_at)
      SELECT ${a.accountId},'test','App '||i,'["library:read"]',unixepoch()+200 FROM n`

      const { approve } = yield* sign(a.id, base)

      expect((yield* approve()).status).toBe(409)

      const [key] = yield* db`SELECT counter FROM passkeys WHERE credential_id=${a.id}`

      expect(key).toEqual({ counter: 0 })
      expect((yield* send("deny")).status).toBe(200)
    }).pipe(withDatabase),
)
