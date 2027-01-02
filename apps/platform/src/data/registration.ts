import { Duration, Effect, String as Str } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlClient } from "effect/sql/SqlClient"
import type { SqlError } from "effect/sql/SqlError"

import { sessionLifetime } from "../auth/policy.ts"

export type Credential = {
  counter: number
  id: string
  publicKey: Uint8Array
}

const registrationError = Effect.mapError(({ reason }: SqlError) =>
  Str.includes(String(reason.cause), "SQLITE_CONSTRAINT")
    ? HttpApiError.Conflict.make({})
    : HttpApiError.ServiceUnavailable.make({}),
)

export const register = Effect.fn("Accounts.register")(function* (input: {
  credential: Credential
  displayName: string
  invitationHash: Uint8Array
  sessionHash: Uint8Array
  userHandle: string
}) {
  const { credential, displayName, invitationHash, sessionHash, userHandle } = input

  const sql = yield* SqlClient

  yield* sql
    .batch([
      sql`INSERT INTO accounts (id, display_name)
          VALUES (${userHandle}, (SELECT ${displayName} FROM invitations
            WHERE token_hash = ${invitationHash} AND expires_at > unixepoch()))`,
      sql`INSERT INTO passkeys (credential_id, account_id, public_key, counter, name)
          VALUES (${credential.id}, ${userHandle}, ${credential.publicKey}, ${credential.counter}, 'Mijn passkey')`,
      sql`INSERT INTO sessions (token_hash, credential_id, expires_at)
          VALUES (${sessionHash}, ${credential.id}, unixepoch() + ${Duration.toSeconds(sessionLifetime)})`,
      sql`DELETE FROM invitations WHERE token_hash = ${invitationHash}`,
    ])
    .pipe(registrationError)
})
