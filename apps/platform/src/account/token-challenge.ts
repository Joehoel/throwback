import { Array as Arr, Duration, Effect, Schema } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlSchema } from "effect/sql"
import { SqlClient } from "effect/sql/SqlClient"
import type { Fragment } from "effect/sql/Statement"

import { prove, requestOptions } from "../auth/assertion.ts"
import { challengeCookie, sessionCookie, takeChallengeCookie } from "../auth/cookies.ts"
import { challengeLifetime } from "../auth/policy.ts"
import { authorized, databaseError, owner } from "../data/database.ts"
import { Choice, RequestId } from "../protocol/oauth.ts"
import type { Assertion } from "../protocol/passkeys.ts"
import { TokenRequest } from "../protocol/tokens.ts"
import { identity } from "./identity.ts"

const decision = Schema.Struct({ requestId: RequestId, ...Choice.fields })
const settings = Schema.fromJsonString(Schema.Union([TokenRequest, decision]))
const encode = Schema.encodeEffect(settings)

export const options = Effect.fn("Tokens.options")(function* (input: typeof settings.Type) {
  const session = yield* sessionCookie.read
  const { credentials } = yield* identity(session)
  const result = yield* requestOptions(credentials)
  const { send, tokenHash } = yield* challengeCookie.create
  const requested = yield* encode(input).pipe(databaseError)
  const sql = yield* SqlClient
  const account = yield* owner(session)

  const [created] = yield* sql
    .batch([
      sql`INSERT INTO token_challenges (token_hash,session_hash,challenge,settings,expires_at)
      SELECT ${tokenHash}, ${session}, ${result.challenge}, ${requested}, unixepoch()+${Duration.toSeconds(challengeLifetime)}
      WHERE EXISTS (${account})
      ON CONFLICT(session_hash) DO UPDATE SET token_hash = excluded.token_hash,
        challenge = excluded.challenge, settings = excluded.settings, expires_at = excluded.expires_at RETURNING 1`,
      sql`DELETE FROM token_challenges WHERE expires_at <= unixepoch()`,
    ])
    .pipe(databaseError)

  if (Arr.isReadonlyArrayEmpty(created)) {
    return yield* HttpApiError.Unauthorized.make({})
  }

  yield* send

  return result
})

const consume = SqlSchema.findOne({
  execute: Effect.fnUntraced(function* ({ cookie, session }) {
    const sql = yield* SqlClient

    return yield* sql`DELETE FROM token_challenges WHERE token_hash = ${cookie} AND session_hash = ${session}
      AND expires_at > unixepoch() RETURNING challenge, settings`
  }),
  Request: Schema.Struct({ cookie: Schema.Uint8Array, session: Schema.Uint8Array }),
  Result: Schema.Struct({ challenge: Schema.NonEmptyString, settings }),
})

export const verifyIssue = Effect.fn("Tokens.verifyIssue")(function* (assertion: typeof Assertion.Type) {
  const session = yield* sessionCookie.read
  const cookie = yield* takeChallengeCookie
  const request = yield* consume({ cookie, session }).pipe(authorized)
  const { accountId } = yield* identity(session)
  const proof = yield* prove(assertion, request.challenge, accountId)

  const sql = yield* SqlClient
  const account = yield* owner(session)

  const verified = sql`SELECT account_id FROM passkeys WHERE account_id = (${account}) AND account_id = ${proof.accountId}
    AND credential_id = ${proof.id} AND public_key = ${proof.publicKey} AND counter = ${proof.counter}`

  const recordUse = (
    created: Fragment,
  ) => sql`UPDATE passkeys SET last_used_at = unixepoch(), counter = ${proof.newCounter}
        WHERE credential_id = ${proof.id} AND EXISTS (${created})`

  return { account, recordUse, settings: request.settings, verified }
})
