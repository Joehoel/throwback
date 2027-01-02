import { expect } from "@effect/vitest"
import { Effect, Result, Array as Arr, String as Str } from "effect"

import { consumeChallenge, issueChallenge } from "../data/challenges.ts"
import { it, checkRows } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { getAccount } from "../data/sessions.ts"
import { changesFor } from "./changes.ts"

const extra = { counter: 0, id: "extra", publicKey: new Uint8Array([0, 5, 7]) }

it.live(
  "keeps a usable passkey under concurrent removals and revokes sessions on a deleted key",
  ({ db, withDatabase }) =>
    Effect.gen(function* () {
      const { id, sessionHash } = yield* createAccount("a")

      const secondSession = new Uint8Array(32)

      const first = yield* changesFor(sessionHash)

      const second = yield* changesFor(secondSession)

      yield* first.addPasskey(extra, "Laptop")

      yield* db`INSERT INTO sessions (token_hash, credential_id, expires_at) VALUES (${secondSession}, ${extra.id}, unixepoch() + 60)`

      const results = yield* Effect.all([first.removePasskey(extra.id), second.removePasskey(id)], {
        concurrency: 2,
        mode: "result",
      })

      expect(Arr.filter(results, Result.isSuccess)).toHaveLength(1)

      yield* checkRows("passkeys", 1)

      yield* checkRows("sessions", 1)
    }).pipe(withDatabase),
)

it.live("enforces the last-key guard and forbids duplicate or cross-account enrollment", ({ withDatabase }) =>
  Effect.gen(function* () {
    const a = yield* createAccount("a")

    const b = yield* createAccount("b")

    const first = yield* changesFor(a.sessionHash)

    const denied = yield* first.removePasskey(a.id).pipe(Effect.flip)

    const second = yield* changesFor(b.sessionHash)

    const duplicate = yield* second.addPasskey({ ...extra, id: a.id }, "Other").pipe(Effect.flip)

    const other = yield* first.confirmKey({ ...b, counter: 0, newCounter: 1 }).pipe(Effect.flip)

    expect(denied._tag).toBe("Conflict")
    expect(duplicate._tag).toBe("Conflict")
    expect(other._tag).toBe("Conflict")

    yield* checkRows("passkeys", 2)
  }).pipe(withDatabase),
)

it.live(
  "revokes all other sessions for this account, including pending authorizations, and preserves other accounts",
  ({ db, withDatabase }) =>
    Effect.gen(function* () {
      const a = yield* createAccount("a")

      const b = yield* createAccount("b")

      const first = yield* changesFor(a.sessionHash)

      const secondSession = new Uint8Array(32)
      const tokenHash = new Uint8Array(32).fill(1)

      yield* first.addPasskey(extra, "Laptop")

      yield* db`INSERT INTO sessions (token_hash, credential_id, expires_at) VALUES (${secondSession}, ${extra.id}, unixepoch() + 60)`

      yield* issueChallenge({
        challenge: Str.repeat("c", 43),
        purpose: "add",
        sessionHash: secondSession,
        tokenHash,
      })

      const mismatch = yield* consumeChallenge(tokenHash, {
        purpose: "add",
        sessionHash: a.sessionHash,
      }).pipe(Effect.flip)

      expect(mismatch._tag).toBe("Unauthorized")

      yield* checkRows("auth_challenges", 1)

      expect((yield* getAccount(a.sessionHash))?.otherSessions).toBe(1)

      yield* first.revokeOthers()

      expect((yield* getAccount(a.sessionHash))?.otherSessions).toBe(0)

      const revoked = yield* getAccount(secondSession)

      expect(revoked).toBeNull()

      const independent = yield* getAccount(b.sessionHash)

      expect(independent).not.toBeNull()

      yield* checkRows("auth_challenges", 0)
    }).pipe(withDatabase),
)
