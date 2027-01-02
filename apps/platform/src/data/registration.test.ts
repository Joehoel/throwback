import { expect } from "@effect/vitest"
import { Effect, Result, String as Str, Array as Arr } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

import { it, firstRow } from "./database.fixture.ts"
import { register } from "./registration.ts"

const input = {
  credential: { counter: 0, id: "key", publicKey: new Uint8Array([128, 0, 255]) },
  displayName: "Dani",
  invitationHash: new Uint8Array(32),
  sessionHash: new Uint8Array(32).fill(1),
  userHandle: Str.repeat("a", 43),
}

const invite = Effect.fnUntraced(function* (hash: Uint8Array) {
  const db = yield* SqlClient

  yield* db`INSERT INTO invitations (token_hash, expires_at) VALUES (${hash}, unixepoch() + 60)`
})

const counts = Effect.gen(function* () {
  const db = yield* SqlClient

  const [row] = yield* db`SELECT (SELECT count(*) FROM accounts) AS accounts,
          (SELECT count(*) FROM passkeys) AS passkeys,
          (SELECT count(*) FROM sessions) AS sessions,
          (SELECT count(*) FROM invitations) AS invitations`

  return row
})

it.live("only allows one registration to claim the invitation", ({ db, withDatabase }) =>
  Effect.gen(function* () {
    yield* invite(input.invitationHash)

    const results = yield* Effect.forEach(
      [
        input,
        {
          ...input,
          credential: { ...input.credential, id: "another" },
          sessionHash: new Uint8Array(32).fill(4),
          userHandle: Str.repeat("b", 43),
        },
      ],
      (candidate) => register(candidate).pipe(Effect.result),
      { concurrency: 2 },
    )

    expect(Arr.filter(results, Result.isSuccess)).toHaveLength(1)

    const totals = yield* counts

    expect(totals).toEqual({ accounts: 1, invitations: 0, passkeys: 1, sessions: 1 })

    const credential = yield* firstRow(db`SELECT public_key FROM passkeys`)

    expect(credential).toEqual({ public_key: [128, 0, 255] })
  }).pipe(withDatabase),
)

it.live("rolls the whole registration back when the passkey is already in use", ({ withDatabase }) =>
  Effect.gen(function* () {
    yield* invite(input.invitationHash)

    yield* register(input)

    const invitationHash = new Uint8Array(32).fill(5)

    yield* invite(invitationHash)

    const attempt = register({
      ...input,
      invitationHash,
      sessionHash: new Uint8Array(32).fill(2),
      userHandle: Str.repeat("b", 43),
    })

    const result = yield* attempt.pipe(Effect.flip)

    expect(result._tag).toBe("Conflict")

    const totals = yield* counts

    expect(totals).toEqual({ accounts: 1, invitations: 1, passkeys: 1, sessions: 1 })
  }).pipe(withDatabase),
)

it.live("checks invitation expiry at commit and never creates a partial account", ({ db, withDatabase }) =>
  Effect.gen(function* () {
    yield* db`INSERT INTO invitations (token_hash, expires_at) VALUES (${input.invitationHash}, unixepoch())`

    const failure = yield* register(input).pipe(Effect.flip)

    expect(failure._tag).toBe("Conflict")

    const totals = yield* counts

    expect(totals).toEqual({ accounts: 0, invitations: 1, passkeys: 0, sessions: 0 })
  }).pipe(withDatabase),
)
