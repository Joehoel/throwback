import { Effect, String as Str } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { hash } from "../auth/crypto.ts"

export const createAccount = Effect.fnUntraced(function* (letter: string) {
  const db = yield* SqlClient
  const accountId = Str.repeat(letter, 43)
  const id = "key-" + letter
  const token = Str.repeat(Str.toUpperCase(letter), 43)

  const sessionHash = yield* hash(token)

  const publicKey = new Uint8Array([0, 2, 255])

  yield* db.batch([
    db`INSERT INTO accounts (id, display_name) VALUES (${accountId}, ${"User " + letter})`,
    db`INSERT INTO passkeys (credential_id, account_id, public_key, counter, name) VALUES (${id}, ${accountId}, ${publicKey}, 0, 'Phone')`,
    db`INSERT INTO sessions (token_hash, credential_id, expires_at) VALUES (${sessionHash}, ${id}, unixepoch() + 60)`,
  ])

  return { accountId, cookie: "__Host-throwback-session=" + token, id, publicKey, sessionHash }
})
