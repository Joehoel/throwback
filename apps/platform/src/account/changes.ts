import { Array as Arr, Effect } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlClient } from "effect/sql/SqlClient"
import type { Statement } from "effect/sql/Statement"

import { databaseError, owner } from "../data/database.ts"
import type { Credential } from "../data/registration.ts"
import type { Proof } from "../data/sessions.ts"

export const changesFor = Effect.fn("Account.changesFor")(function* (token: Uint8Array) {
  const sql = yield* SqlClient
  const account = yield* owner(token)

  const authorized = Effect.fn("Account.authorized")(function* (update: Statement<unknown>) {
    const [session, result] = yield* sql.batch([account, update]).pipe(databaseError)

    if (Arr.isReadonlyArrayEmpty(session)) {
      return yield* HttpApiError.Unauthorized.make({})
    }

    return result
  })

  const change = Effect.fnUntraced(function* (update: Statement<unknown>) {
    const result = yield* authorized(update)

    if (Arr.isReadonlyArrayEmpty(result)) {
      return yield* HttpApiError.Conflict.make({})
    }
  })

  return {
    addPasskey: (key: Credential, name: string) =>
      change(sql`INSERT INTO passkeys (account_id,credential_id,public_key,counter,name)
        SELECT account_id, ${key.id}, ${key.publicKey}, ${key.counter}, ${name} FROM (${account}) WHERE true
        ON CONFLICT(credential_id) DO NOTHING RETURNING credential_id`),
    confirmKey: (proof: Proof) =>
      change(sql`UPDATE passkeys SET counter = ${proof.newCounter}, last_used_at = unixepoch()
        WHERE account_id = (${account}) AND credential_id = ${proof.id} AND public_key = ${proof.publicKey}
          AND counter = ${proof.counter} RETURNING credential_id`),
    removePasskey: (id: string) =>
      change(sql`DELETE FROM passkeys WHERE account_id = (${account}) AND credential_id = ${id}
        AND EXISTS (SELECT 1 FROM passkeys other
                    WHERE other.account_id = passkeys.account_id AND other.credential_id <> ${id})
        RETURNING credential_id`),
    rename: (name: string) =>
      change(sql`UPDATE accounts SET display_name = ${name} WHERE id = (${account}) RETURNING id`),
    renamePasskey: (id: string, name: string) =>
      change(sql`UPDATE passkeys SET name = ${name} WHERE account_id = (${account}) AND credential_id = ${id}
        RETURNING credential_id`),
    revokeOthers: () =>
      authorized(sql`DELETE FROM sessions WHERE token_hash <> ${token} AND credential_id IN
          (SELECT credential_id FROM passkeys WHERE account_id = (${account}))`).pipe(Effect.asVoid),
  }
})
