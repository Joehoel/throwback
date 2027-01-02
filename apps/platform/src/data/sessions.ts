import { Array as Arr, Duration, Effect, Schema, Struct } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlSchema } from "effect/sql"
import { SqlClient } from "effect/sql/SqlClient"

import { sessionLifetime } from "../auth/policy.ts"
import { CredentialId } from "../protocol/passkeys.ts"
import { Account, Passkey } from "../protocol/session.ts"
import { bytes, authorized, databaseError } from "./database.ts"
import type { Credential } from "./registration.ts"

const credential = SqlSchema.findOne({
  execute: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient

    return yield* sql`SELECT account_id AS accountId, credential_id AS id, public_key AS publicKey, counter
        FROM passkeys WHERE credential_id = ${id}`
  }),
  Request: Schema.String,
  Result: Schema.Struct({
    accountId: Schema.String,
    counter: Schema.Natural,
    id: CredentialId,
    publicKey: bytes,
  }),
})

export const findCredential = Effect.fn("Sessions.findCredential")((id: string) =>
  credential(id).pipe(authorized),
)

export type Proof = Credential & {
  accountId: string
  newCounter: number
}

export const login = Effect.fn("Sessions.login")(function* (proof: Proof, sessionHash: Uint8Array) {
  const { accountId, counter, id, newCounter, publicKey } = proof

  const sql = yield* SqlClient

  const [created] = yield* sql
    .batch([
      sql`INSERT INTO sessions (token_hash, credential_id, expires_at)
          SELECT ${sessionHash}, credential_id, unixepoch() + ${Duration.toSeconds(sessionLifetime)} FROM passkeys
          WHERE credential_id = ${id} AND account_id = ${accountId} AND public_key = ${publicKey} AND counter = ${counter}
          RETURNING 1`,
      sql`UPDATE passkeys SET last_used_at = unixepoch(), counter = ${newCounter}
          WHERE credential_id = ${id} AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = ${sessionHash})`,
    ])
    .pipe(databaseError)

  if (Arr.isReadonlyArrayEmpty(created)) {
    return yield* HttpApiError.Unauthorized.make({})
  }
})

export const logout = Effect.fn("Sessions.logout")(function* (sessionHash: Uint8Array) {
  const sql = yield* SqlClient

  yield* sql`DELETE FROM sessions WHERE token_hash = ${sessionHash}`.pipe(databaseError)
})

const passkeyFields = Struct.keys(Passkey.fields)

const accountKeys = SqlSchema.findAll({
  execute: Effect.fnUntraced(function* (sessionHash) {
    const sql = yield* SqlClient

    return yield* sql`SELECT a.display_name AS displayName, p.credential_id AS id, p.name, p.created_at AS createdAt,
            p.last_used_at AS lastUsedAt, p.credential_id = s.credential_id AS current,
            (SELECT count(*) FROM sessions other WHERE other.credential_id = p.credential_id
               AND other.token_hash <> s.token_hash AND other.expires_at > unixepoch()) AS otherSessions
       FROM sessions s
       JOIN passkeys active ON active.credential_id = s.credential_id
       JOIN accounts a ON a.id = active.account_id
       JOIN passkeys p ON p.account_id = a.id
      WHERE s.token_hash = ${sessionHash} AND s.expires_at > unixepoch()
      ORDER BY current DESC, p.created_at, p.credential_id`
  }),
  Request: Schema.Uint8Array,
  Result: Schema.Struct({
    ...Passkey.fields,
    current: Schema.BooleanFromBit,
    displayName: Account.fields.displayName,
    otherSessions: Account.fields.otherSessions,
  }),
})

export const getAccount = Effect.fn("Sessions.getAccount")(function* (sessionHash: Uint8Array) {
  const keys = yield* accountKeys(sessionHash).pipe(databaseError)

  if (Arr.isArrayEmpty(keys)) {
    return null
  }

  return {
    displayName: keys[0].displayName,
    otherSessions: Arr.reduce(keys, 0, (total, row) => total + row.otherSessions),
    passkeys: Arr.map(keys, Struct.pick(passkeyFields)),
  }
})
