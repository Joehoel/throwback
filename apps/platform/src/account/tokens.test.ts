import { expect } from "@effect/vitest"
import { isoCBOR } from "@simplewebauthn/server/helpers"
import { Array as Arr, Order, Bytes, Effect, Redacted, String as Str } from "effect"
import { Signature } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { SqlClient } from "effect/sql/SqlClient"

import { encode, it, json, origin, readBody } from "../api.fixture.ts"
import { authenticate } from "../auth/bearer.ts"
import { hash } from "../auth/crypto.ts"
import { checkRows, firstRow } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { RequestOptions } from "../protocol/passkeys.ts"
import { IssuedToken } from "../protocol/tokens.ts"

const path = "/api/account/tokens"
const options = path + "/options"
const input = { days: 30, name: "Laptop", scopes: ["library:read", "previews:read"] }
const challenge = (response: Response) => Str.split(response.headers.get("Set-Cookie") ?? "", ";")[0]
const readOptions = readBody(RequestOptions)
const readToken = readBody(IssuedToken)
const headers = (cookie: string) => ({ "Content-Type": "application/json", Cookie: cookie, Origin: origin })

const signed = Effect.provide(Signature.layerWebCrypto)

const assertion = Effect.fnUntraced(function* (id: string, response: Response) {
  const { challenge, rpId } = yield* readOptions(response)
  const sql = yield* SqlClient
  const signer = yield* Signature.Signature
  const pair = yield* signer.generateKeyPair(Signature.ed25519)
  const x = yield* Signature.toBytes(pair.publicKey)

  const key = isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 1],
      [3, -8],
      [-1, 6],
      [-2, x],
    ]),
  )

  yield* sql`UPDATE passkeys SET public_key = ${key} WHERE credential_id = ${id}`

  const client = yield* encode({ challenge, origin, type: "webauthn.get" })
  const digest = yield* hash(client)
  const domain = yield* hash(rpId)
  const data = Bytes.concat([domain, new Uint8Array([5, 0, 0, 0, 1])])
  const signature = yield* signer.sign(pair.privateKey, Bytes.concat([data, digest]))

  return {
    clientExtensionResults: {},
    id,
    rawId: id,
    response: {
      authenticatorData: Base64Url.encode(data),
      clientDataJSON: Base64Url.encode(new TextEncoder().encode(client)),
      signature: Base64Url.encode(signature),
    },
    type: "public-key",
  }
})

it.live(
  "issues once for a fresh passkey, lists only metadata and rechecks revocation on every operation",
  ({ db, post, request, withDatabase }) =>
    Effect.gen(function* () {
      const a = yield* createAccount("a")
      const b = yield* createAccount("b")
      const start = yield* post(options, input, a.cookie)
      const cookie = challenge(start)
      const proof = yield* assertion(a.id, start)
      const issue = (session: string) => post(path, proof, session + "; " + cookie)

      expect((yield* issue(b.cookie)).status).toBe(401)

      const attempts = yield* Effect.all([issue(a.cookie), issue(a.cookie)], { concurrency: 2 })

      const [result, replay] = Arr.sort(
        attempts,
        Order.mapInput(Order.Number, (response: Response) => response.status),
      )

      expect(replay.status).toBe(401)

      expect(result.status).toBe(201)
      expect(result.headers.get("Cache-Control")).toBe("no-store")
      expect((yield* issue(a.cookie)).status).toBe(401)

      const { secret, token } = yield* readToken(result)

      expect(token.scopes).toEqual(input.scopes)
      expect(token.expiresAt - token.createdAt).toBe(30 * 86_400)
      expect(String(secret)).not.toContain(Redacted.value(secret))

      const digest = yield* secret.pipe(Redacted.value, hash)
      const stored = yield* firstRow(db`SELECT count(*) AS n FROM personal_tokens WHERE token_hash=${digest}`)
      const key = yield* firstRow(db`SELECT counter FROM passkeys WHERE credential_id=${a.id}`)

      expect(stored).toEqual({ n: 1 })
      expect(key).toEqual({ counter: 1 })

      const revoke = (cookie: string) =>
        request(path + "/" + token.id, { headers: headers(cookie), method: "DELETE" })

      const other = yield* request(path, { headers: headers(b.cookie) }).pipe(Effect.flatMap(json))

      expect(other).toEqual([])
      expect((yield* revoke(b.cookie)).status).toBe(204)

      const own = yield* request(path, { headers: headers(a.cookie) }).pipe(Effect.flatMap(json))
      const { principal } = yield* authenticate(secret)
      const account = Effect.flatten(principal.account)
      const active = yield* account

      expect(own).toEqual([token])
      expect(principal.scopes).toEqual(input.scopes)
      expect(active).toEqual([{ account_id: a.accountId }])
      expect((yield* revoke(a.cookie)).status).toBe(204)

      const inactive = yield* account

      expect(inactive).toEqual([])
      expect((yield* secret.pipe(authenticate, Effect.flip))._tag).toBe("Unauthorized")

      yield* checkRows("token_challenges", 0)

      yield* checkRows("personal_tokens", 0)
    }).pipe(signed, withDatabase),
)

it.live(
  "isolates token challenges from key enrollment, replacement and expired requests",
  ({ db, post, request, withDatabase }) =>
    Effect.gen(function* () {
      const { cookie, id } = yield* createAccount("a")

      expect((yield* request(path)).status).toBe(401)
      expect((yield* post(options, input)).status).toBe(401)

      const sign = Effect.fnUntraced(function* (url: string) {
        const start = yield* post(url, input, cookie)
        const proof = yield* assertion(id, start)

        return () => post(path, proof, cookie + "; " + challenge(start))
      })

      const enrollment = yield* sign("/api/account/passkeys/authorize/options")

      expect((yield* enrollment()).status).toBe(401)

      const first = yield* sign(options)
      const second = yield* sign(options)

      expect((yield* first()).status).toBe(401)

      yield* db`UPDATE token_challenges SET expires_at = unixepoch()`

      expect((yield* second()).status).toBe(401)

      yield* checkRows("personal_tokens", 0)
    }).pipe(signed, withDatabase),
)

it.live(
  "rejects unrecognised, repeated or incomplete scopes and excessive lifetimes",
  ({ post, withDatabase }) =>
    Effect.gen(function* () {
      const { cookie } = yield* createAccount("a")

      for (const change of [
        { days: 365 },
        { scopes: ["groups:write"] },
        { scopes: ["library:read", "library:read"] },
        { scopes: ["library:read", "internal"] },
      ]) {
        expect((yield* post(options, { ...input, ...change }, cookie)).status).toBe(400)
      }

      yield* checkRows("token_challenges", 0)
    }).pipe(withDatabase),
)

it.live(
  "refuses expired or malformed tokens and never accepts a session cookie as a token",
  ({ db, withDatabase }) =>
    Effect.gen(function* () {
      const { accountId, cookie } = yield* createAccount("a")
      const token = "tb_" + Str.repeat("t", 43)
      const digest = yield* hash(token)

      yield* db`INSERT INTO personal_tokens(account_id,token_hash,name,scopes,created_at,expires_at)
      VALUES (${accountId},${digest},'Expired','["library:read"]',unixepoch()-1,unixepoch())`

      for (const value of [token, Str.split(cookie, "=")[1], "invalid"]) {
        const result = yield* Redacted.make(value).pipe(authenticate, Effect.flip)

        expect(result._tag).toBe("Unauthorized")
      }
    }).pipe(withDatabase),
)

it.live(
  "limits active tokens per account without consuming a passkey counter on rejection",
  ({ db, post, withDatabase }) =>
    Effect.gen(function* () {
      const { accountId, cookie, id } = yield* createAccount("a")

      const create = Effect.fnUntraced(function* () {
        const start = yield* post(options, input, cookie)
        const proof = yield* assertion(id, start)

        return yield* post(path, proof, cookie + "; " + challenge(start))
      })

      yield* db`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<20)
       INSERT INTO personal_tokens(account_id,token_hash,name,scopes,created_at,expires_at)
       SELECT ${accountId},randomblob(32),'Token '||i,'["library:read"]',unixepoch()-1,unixepoch()+60 FROM n`

      expect((yield* create()).status).toBe(409)

      const key = yield* firstRow(db`SELECT counter FROM passkeys WHERE credential_id=${id}`)

      expect(key).toEqual({ counter: 0 })

      yield* db`UPDATE personal_tokens SET expires_at=unixepoch() WHERE name='Token 1'`

      expect((yield* create()).status).toBe(201)

      yield* checkRows("personal_tokens", 20)
    }).pipe(signed, withDatabase),
)
