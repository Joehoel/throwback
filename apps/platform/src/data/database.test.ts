import { expect } from "@effect/vitest"
import { Effect, Predicate, String as Str } from "effect"
import type { Statement } from "effect/sql/Statement"

import { it, checkRows } from "./database.fixture.ts"

const insert = (statement: Statement<unknown>) =>
  statement.pipe(Effect.mapError(({ reason }) => (Predicate.isError(reason.cause) ? reason.cause : reason)))

it.live("rejects invalid names, handles and orphaned or malformed credentials", ({ db }) =>
  Effect.gen(function* () {
    const id = Str.repeat("u", 43)

    const account = (name: string, key = id) =>
      insert(db`INSERT INTO accounts (id, display_name) VALUES (${key}, ${name})`)

    for (const name of ["", "   ", " leading", "trailing ", Str.repeat("n", 65)]) {
      expect((yield* Effect.flip(account(name))).message).toContain("SQLITE_CONSTRAINT")
    }

    expect((yield* Effect.flip(account("Ada", "not an opaque handle"))).message).toContain(
      "SQLITE_CONSTRAINT",
    )

    const passkey = (key: Uint8Array | string, counter: number) =>
      insert(db`INSERT INTO passkeys (credential_id, account_id, public_key, counter, name)
           VALUES ('key', ${id}, ${key}, ${counter}, 'Laptop')`)

    const key = new Uint8Array([0, 1, 2])

    expect((yield* Effect.flip(passkey(key, 0))).message).toContain("FOREIGN KEY")

    yield* account("Ada")

    expect((yield* Effect.flip(passkey("text", 0))).message).toContain("SQLITE_CONSTRAINT")

    expect((yield* Effect.flip(passkey(key, -1))).message).toContain("SQLITE_CONSTRAINT")

    expect((yield* Effect.flip(passkey(key, 2 ** 32))).message).toContain("SQLITE_CONSTRAINT")
  }),
)

it.live(
  "requires a real session for passkey management and removes dependent data on deletion",
  ({ db, withDatabase }) =>
    Effect.gen(function* () {
      const id = Str.repeat("a", 43)
      const token = new Uint8Array(32)

      const challenge = (purpose: string, hash: Uint8Array | null) =>
        insert(db`INSERT INTO auth_challenges (token_hash, challenge, purpose, expires_at, session_hash)
        VALUES (randomblob(32), ${id}, ${purpose}, unixepoch() + 60, ${hash})`)

      for (const purpose of ["add", "register", "unknown"]) {
        expect((yield* Effect.flip(challenge(purpose, null))).message).toContain("SQLITE_CONSTRAINT")
      }

      yield* db.batch([
        db`INSERT INTO accounts (id, display_name) VALUES (${id}, 'Ada')`,
        db`INSERT INTO passkeys (credential_id, account_id, public_key, counter, name)
       VALUES ('key', ${id}, randomblob(32), 0, 'Phone')`,
      ])

      const session = (hash: Uint8Array, ttl: number) =>
        insert(db`INSERT INTO sessions (token_hash, credential_id, expires_at)
           VALUES (${hash}, 'key', unixepoch() + ${ttl})`)

      expect((yield* Effect.flip(session(new Uint8Array(16), 60))).message).toContain("SQLITE_CONSTRAINT")

      expect((yield* Effect.flip(session(token, 0))).message).toContain("SQLITE_CONSTRAINT")

      yield* session(token, 60)

      yield* challenge("reauthenticate", token)

      yield* insert(db`DELETE FROM accounts WHERE id = ${id}`)

      yield* checkRows("passkeys", 0)

      yield* checkRows("sessions", 0)

      yield* checkRows("auth_challenges", 0)
    }).pipe(withDatabase),
)
