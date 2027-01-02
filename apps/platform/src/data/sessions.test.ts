import { expect } from "@effect/vitest"
import { Effect, Result, Array as Arr } from "effect"

import { it, checkRows } from "./database.fixture.ts"
import { createAccount } from "./sessions.fixture.ts"
import { findCredential, getAccount, login, logout } from "./sessions.ts"

it.live(
  "does not roll back a signature counter or issue a second session from a stale read",
  ({ withDatabase }) =>
    Effect.gen(function* () {
      const { id, sessionHash } = yield* createAccount("a")

      const key = yield* findCredential(id)

      const attempts = yield* Effect.forEach(
        [1, 2],
        (newCounter) =>
          login({ ...key, newCounter }, new Uint8Array(32).fill(newCounter)).pipe(Effect.result),
        { concurrency: 2 },
      )

      expect(Arr.filter(attempts, Result.isSuccess)).toHaveLength(1)
      expect(Arr.filter(attempts, Result.isFailure)).toHaveLength(1)

      expect((yield* findCredential(id)).counter).toBeGreaterThan(0)

      expect((yield* getAccount(sessionHash))?.otherSessions).toBe(1)
    }).pipe(withDatabase),
)

it.live(
  "supports synced passkeys that keep a zero counter and revokes sessions independently",
  ({ withDatabase }) =>
    Effect.gen(function* () {
      const { id, sessionHash } = yield* createAccount("a")

      const key = yield* findCredential(id)

      const token = new Uint8Array(32)

      yield* login({ ...key, newCounter: 0 }, token)

      yield* logout(sessionHash)

      const revoked = yield* getAccount(sessionHash)

      expect(revoked).toBeNull()

      const current = yield* getAccount(token)

      expect(current).toMatchObject({
        displayName: "User a",
        otherSessions: 0,
        passkeys: [{ current: true, id, lastUsedAt: expect.any(Number) }],
      })
    }).pipe(withDatabase),
)

it.live("cannot use a credential after it is revoked during verification", ({ db, withDatabase }) =>
  Effect.gen(function* () {
    const { id } = yield* createAccount("a")

    const key = yield* findCredential(id)

    yield* db`DELETE FROM passkeys WHERE credential_id = ${id}`

    const failure = yield* login({ ...key, newCounter: 1 }, new Uint8Array(32)).pipe(Effect.flip)

    expect(failure._tag).toBe("Unauthorized")

    yield* checkRows("sessions", 0)
  }).pipe(withDatabase),
)
