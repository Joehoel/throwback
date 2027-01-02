import type { Scope } from "@throwback/protocol/security"
import { Effect, Redacted, String as Str } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { encode } from "../api.fixture.ts"
import { hash } from "../auth/crypto.ts"

export const grant = Effect.fnUntraced(function* (
  accountId: string,
  letter: string,
  scopes: ReadonlyArray<Scope> = ["library:read"],
) {
  const sql = yield* SqlClient
  const token = "tb_" + Str.repeat(letter, 43)
  const digest = yield* hash(token)
  const rights = yield* encode(scopes)

  yield* sql`INSERT INTO personal_tokens(account_id,token_hash,name,scopes,expires_at)
    VALUES (${accountId},${digest},'API test',${rights},unixepoch()+60)`

  return { authorization: "Bearer " + token, token: Redacted.make(token) }
})
