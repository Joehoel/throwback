import { Array as Arr, Duration, Effect, Schema } from "effect"
import { HttpApiError } from "effect/http-api"
import { SqlSchema } from "effect/sql"
import { SqlClient } from "effect/sql/SqlClient"

import { hash } from "../auth/crypto.ts"
import { databaseError, owner } from "../data/database.ts"
import { connectionsFor, type Link } from "./links.ts"
import type { SourceSession } from "./session.ts"
import { open, seal } from "./vault.ts"

const purpose = (session: SourceSession, state: string) =>
  Arr.join(["pkce", session.provider, session.accountId, state], ":")

const grant = Schema.Struct({ verifier: Schema.String })
const grantLifetime = Duration.minutes(10)

export const issue = Effect.fn("Sources.issue")(function* (
  session: SourceSession,
  state: string,
  verifier: string,
) {
  const digest = yield* hash(state)
  const encrypted = yield* seal(purpose(session, state), verifier)

  const sql = yield* SqlClient
  const account = yield* owner(session.token)

  const [, result] = yield* sql
    .batch([
      sql`DELETE FROM source_authorizations WHERE expires_at <= unixepoch()`,
      sql`INSERT INTO source_authorizations (account_id, provider, session_hash, state_hash, verifier, expires_at)
          SELECT p.account_id, ${session.provider}, ${session.token}, ${digest}, ${encrypted}, unixepoch() + ${Duration.toSeconds(grantLifetime)}
          FROM (${account}) p WHERE p.account_id = ${session.accountId}
          ON CONFLICT(account_id, provider) DO UPDATE SET session_hash = excluded.session_hash,
            state_hash = excluded.state_hash, verifier = excluded.verifier, claimed = 0, expires_at = excluded.expires_at
          RETURNING 1`,
    ])
    .pipe(databaseError)

  if (Arr.isReadonlyArrayEmpty(result)) {
    return yield* HttpApiError.Unauthorized.make({})
  }
})

export const claim = Effect.fn("Sources.claim")(function* (session: SourceSession, state: string) {
  const digest = yield* hash(state)

  const sql = yield* SqlClient
  const account = yield* owner(session.token)

  const take = SqlSchema.findOne({
    execute: (key) => sql`UPDATE source_authorizations SET claimed = 1
        WHERE account_id = (${account}) AND provider = ${session.provider}
          AND session_hash = ${session.token} AND state_hash = ${key}
          AND claimed = 0 AND expires_at > unixepoch() RETURNING verifier`,
    Request: Schema.Uint8Array,
    Result: grant,
  })

  const { verifier } = yield* Effect.acquireRelease(
    take(digest).pipe(
      Effect.mapError((error) =>
        error._tag === "NoSuchElementError"
          ? HttpApiError.Forbidden.make({})
          : HttpApiError.ServiceUnavailable.make({}),
      ),
    ),
    () =>
      sql`DELETE FROM source_authorizations WHERE session_hash = ${session.token}
        AND provider = ${session.provider} AND state_hash = ${digest}`.pipe(Effect.ignore),
  )

  const connections = yield* connectionsFor(session)

  return {
    finish: (link: Link) => connections.finish(digest, link),
    verifier: yield* open(purpose(session, state), verifier),
  }
})
