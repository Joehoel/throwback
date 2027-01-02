import { Effect, Schema } from "effect"
import { SqlSchema } from "effect/sql"

import { sessionCookie } from "../auth/cookies.ts"
import { authorized, owner } from "../data/database.ts"

const lookup = SqlSchema.findOne({
  execute: (token) => Effect.flatten(owner(token)),
  Request: Schema.Uint8Array,
  Result: Schema.Struct({ account_id: Schema.NonEmptyString }),
})

export const accountSession = Effect.gen(function* () {
  const token = yield* sessionCookie.read
  const row = yield* lookup(token).pipe(authorized)

  return { accountId: row.account_id, token }
})

export type AccountSession = Effect.Success<typeof accountSession>

export type SourceSession = AccountSession & { readonly provider: string }

export type SourceAccount = Pick<SourceSession, "accountId" | "provider">

export const sourceSession = (provider: string) =>
  Effect.map(accountSession, (session) => ({ ...session, provider }))

export const sessionAuthority = ({ token }: AccountSession) =>
  ({ account: owner(token), scopes: "full" }) as const
