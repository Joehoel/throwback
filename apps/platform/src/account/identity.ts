import { Array as Arr, Effect, Schema, Struct } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlSchema } from "effect/sql"
import { SqlClient } from "effect/sql/SqlClient"
import type { Fragment, Statement } from "effect/sql/Statement"

import { sessionCookie } from "../auth/cookies.ts"
import { authorized, databaseError, owner } from "../data/database.ts"
import { CredentialId, Name } from "../protocol/passkeys.ts"

const keys = SqlSchema.findNonEmpty({
  execute: Effect.fnUntraced(function* (token) {
    const sql = yield* SqlClient
    const account = yield* owner(token)

    return yield* sql`SELECT a.id AS accountId, a.display_name AS displayName, p.credential_id AS id
       FROM accounts a JOIN passkeys p ON p.account_id = a.id
      WHERE a.id = (${account})`
  }),
  Request: Schema.Uint8Array,
  Result: Schema.Struct({
    accountId: Schema.String,
    displayName: Name,
    id: CredentialId,
  }),
})

export const identity = Effect.fn("Account.identity")(function* (token: Uint8Array) {
  const rows = yield* keys(token).pipe(authorized)
  const { accountId, displayName } = rows[0]

  return { accountId, credentials: Arr.map(rows, Struct.pick(["id"])), displayName }
})

export const queryAsOwner = Effect.fn("Account.queryAsOwner")(function* (
  statement: (account: Fragment) => Statement<unknown>,
) {
  const account = yield* sessionCookie.read.pipe(Effect.flatMap(owner))
  const sql = yield* SqlClient
  const [active, rows] = yield* sql.batch([account, statement(account)]).pipe(databaseError)

  if (Arr.isReadonlyArrayEmpty(active)) {
    return yield* HttpApiError.Unauthorized.make({})
  }

  return rows
})
