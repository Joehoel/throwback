import { Array as Arr, Duration, Effect, Schema } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlSchema } from "effect/sql"
import { SqlClient } from "effect/sql/SqlClient"

import { challengeLifetime } from "../auth/policy.ts"
import { bytes, authorized, databaseError } from "./database.ts"

type Verification = { purpose: "login" } | { purpose: "reauthenticate" | "add"; sessionHash: Uint8Array }

export type ChallengePurpose =
  | Verification
  | { displayName: string; invitationHash: Uint8Array; purpose: "register"; userHandle: string }

export const issueChallenge = Effect.fn("Accounts.issueChallenge")(function* (
  input: ChallengePurpose & { challenge: string; tokenHash: Uint8Array },
) {
  const { challenge, purpose, tokenHash } = input
  const registration = purpose === "register" ? input : undefined
  const sessionHash = "sessionHash" in input ? input.sessionHash : null

  const invitation = registration?.invitationHash ?? null

  const sql = yield* SqlClient

  const [created] = yield* sql
    .batch([
      sql`INSERT INTO auth_challenges
          (token_hash, challenge, purpose, expires_at, invitation_hash, pending_user_handle, display_name, session_hash)
        SELECT ${tokenHash}, ${challenge}, ${purpose}, unixepoch() + ${Duration.toSeconds(challengeLifetime)},
               ${invitation}, ${registration?.userHandle ?? null}, ${registration?.displayName ?? null}, ${sessionHash}
        WHERE (${invitation} IS NULL OR EXISTS (SELECT 1 FROM invitations WHERE token_hash = ${invitation} AND expires_at > unixepoch()))
          AND (${sessionHash} IS NULL OR EXISTS (SELECT 1 FROM sessions WHERE token_hash = ${sessionHash} AND expires_at > unixepoch()))
        RETURNING 1`,
      sql`DELETE FROM auth_challenges WHERE expires_at <= unixepoch()`,
      sql`DELETE FROM sessions WHERE expires_at <= unixepoch()`,
      sql`DELETE FROM invitations WHERE expires_at <= unixepoch()`,
    ])
    .pipe(databaseError)

  if (Arr.isReadonlyArrayEmpty(created)) {
    return yield* HttpApiError.Forbidden.make({})
  }
})

const registration = SqlSchema.findOne({
  execute: Effect.fnUntraced(function* (tokenHash) {
    const sql = yield* SqlClient

    return yield* sql`DELETE FROM auth_challenges WHERE token_hash = ${tokenHash} AND purpose = 'register' AND expires_at > unixepoch()
        RETURNING challenge, display_name AS displayName, invitation_hash AS invitationHash, pending_user_handle AS userHandle`
  }),
  Request: Schema.Uint8Array,
  Result: Schema.Struct({
    challenge: Schema.String,
    displayName: Schema.String,
    invitationHash: bytes,
    userHandle: Schema.String,
  }),
})

export const consumeRegistration = Effect.fn("Accounts.consumeRegistration")((tokenHash: Uint8Array) =>
  registration(tokenHash).pipe(authorized),
)

const challenge = Schema.Struct({ challenge: Schema.NonEmptyString })

export const consumeChallenge = Effect.fn("Accounts.consumeChallenge")(function* (
  tokenHash: Uint8Array,
  request: Verification,
) {
  const sql = yield* SqlClient

  const consume = SqlSchema.findOne({
    execute: (hash) => sql`DELETE FROM auth_challenges
       WHERE token_hash = ${hash} AND purpose = ${request.purpose}
         AND session_hash IS ${request.purpose === "login" ? null : request.sessionHash}
         AND expires_at > unixepoch() RETURNING challenge`,
    Request: Schema.Uint8Array,
    Result: challenge,
  })

  const row = yield* consume(tokenHash).pipe(authorized)

  return row.challenge
})
