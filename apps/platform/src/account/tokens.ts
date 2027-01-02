import { Array as Arr, Duration, Effect, Redacted, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { SqlClient } from "effect/sql/SqlClient"

import { sessionCookie } from "../auth/cookies.ts"
import { hash } from "../auth/crypto.ts"
import { api } from "../contract.ts"
import { databaseError, decodeRow, owner } from "../data/database.ts"
import type { Assertion } from "../protocol/passkeys.ts"
import { PersonalToken } from "../protocol/tokens.ts"
import { options, verifyIssue } from "./token-challenge.ts"

const scopes = Schema.fromJsonString(PersonalToken.fields.scopes)
const encode = Schema.encodeEffect(scopes)
const row = Schema.Struct({ ...PersonalToken.fields, scopes })
const decode = decodeRow(row)
const decodeList = decodeRow(Schema.Array(row))

const list = Effect.fn("Tokens.list")(function* () {
  const session = yield* sessionCookie.read
  const account = yield* owner(session)
  const sql = yield* SqlClient

  const [active, rows] = yield* sql
    .batch([
      account,
      sql`SELECT id, name, scopes, created_at AS createdAt, expires_at AS expiresAt FROM personal_tokens
      WHERE account_id = (${account}) AND expires_at > unixepoch() ORDER BY created_at DESC, id`,
    ])
    .pipe(databaseError)

  if (Arr.isReadonlyArrayEmpty(active)) {
    return yield* HttpApiError.Unauthorized.make({})
  }

  return yield* decodeList(rows)
})

const issue = Effect.fn("Tokens.issue")(function* (assertion: typeof Assertion.Type) {
  const { proof, session, settings } = yield* verifyIssue(assertion)
  const sql = yield* SqlClient
  const account = yield* owner(session)
  const grants = yield* encode(settings.scopes).pipe(databaseError)
  const random = yield* SecureRandom.SecureRandom
  const bytes = yield* random.randomBytes(32)
  const secret = Redacted.make("tb_" + Base64Url.encode(bytes))
  const digest = yield* secret.pipe(Redacted.value, hash)
  const lifetime = Duration.toSeconds(Duration.days(settings.days))

  const [, [created]] = yield* sql
    .batch([
      sql`DELETE FROM personal_tokens WHERE account_id = (${account}) AND expires_at <= unixepoch()`,
      sql`INSERT INTO personal_tokens (account_id, name, scopes, token_hash, expires_at)
        SELECT p.account_id, ${settings.name}, ${grants}, ${digest}, unixepoch()+${lifetime}
        FROM passkeys p WHERE p.account_id = (${account}) AND p.account_id = ${proof.accountId}
          AND p.credential_id = ${proof.id} AND p.public_key = ${proof.publicKey} AND p.counter = ${proof.counter}
          AND (SELECT count(*) FROM personal_tokens WHERE account_id = p.account_id) < 20
        RETURNING id, name, scopes, created_at AS createdAt, expires_at AS expiresAt`,
      sql`UPDATE passkeys SET last_used_at = unixepoch(), counter = ${proof.newCounter}
        WHERE credential_id = ${proof.id} AND EXISTS (SELECT 1 FROM personal_tokens WHERE token_hash = ${digest})`,
    ])
    .pipe(databaseError)

  if (created === undefined) {
    return yield* HttpApiError.Conflict.make({})
  }

  return { secret, token: yield* decode(created) }
})

const revoke = Effect.fn("Tokens.revoke")(function* (id: string) {
  const session = yield* sessionCookie.read
  const account = yield* owner(session)
  const sql = yield* SqlClient

  const [active] = yield* sql
    .batch([account, sql`DELETE FROM personal_tokens WHERE account_id = (${account}) AND id = ${id}`])
    .pipe(databaseError)

  if (Arr.isReadonlyArrayEmpty(active)) {
    return yield* HttpApiError.Unauthorized.make({})
  }
})

export const tokenHandlers = HttpApiBuilder.group(api, "tokens", (routes) =>
  routes
    .handle("list", list)
    .handle("options", ({ payload }) => options(payload))
    .handle("issue", ({ payload }) => issue(payload))
    .handle("revoke", ({ params }) => revoke(params.id)),
)
