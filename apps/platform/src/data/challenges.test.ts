import { expect } from "@effect/vitest"
import { Effect, Result, String as Str, Array as Arr } from "effect"

import { consumeChallenge, consumeRegistration, issueChallenge } from "./challenges.ts"
import { it, checkRows } from "./database.fixture.ts"

const tokenHash = new Uint8Array(32).fill(1)
const challenge = Str.repeat("x", 43)

const registration = {
  challenge,
  displayName: "Dani",
  invitationHash: new Uint8Array(32).fill(2),
  purpose: "register",
  tokenHash,
  userHandle: Str.repeat("a", 43),
} as const

it.live("rejects a registration without a valid invitation", ({ withDatabase }) =>
  Effect.gen(function* () {
    const result = yield* issueChallenge(registration).pipe(Effect.flip)

    expect(result._tag).toBe("Forbidden")

    yield* checkRows("auth_challenges", 0)
  }).pipe(withDatabase),
)

it.live(
  "binds a registration to its browser and purpose and allows a single concurrent winner",
  ({ db, withDatabase }) =>
    Effect.gen(function* () {
      yield* db`INSERT INTO invitations (token_hash, expires_at) VALUES (${registration.invitationHash}, unixepoch() + 60)`

      yield* issueChallenge(registration)

      const otherBrowser = yield* consumeRegistration(new Uint8Array(32)).pipe(Effect.flip)

      const otherPurpose = yield* consumeChallenge(tokenHash, { purpose: "login" }).pipe(Effect.flip)

      expect(otherBrowser._tag).toBe("Unauthorized")
      expect(otherPurpose._tag).toBe("Unauthorized")

      const take = consumeRegistration(tokenHash)

      const results = yield* Effect.all([take, take], { concurrency: 2, mode: "result" })

      expect(Arr.map(Arr.filter(results, Result.isSuccess), Result.merge)).toEqual([
        {
          challenge,
          displayName: "Dani",
          invitationHash: registration.invitationHash,
          userHandle: registration.userHandle,
        },
      ])

      expect(Arr.filter(results, Result.isFailure)).toHaveLength(1)

      yield* checkRows("invitations", 1)
    }).pipe(withDatabase),
)

it.live(
  "rejects expired challenges before cleanup and clears stale rows on the next attempt",
  ({ db, withDatabase }) =>
    Effect.gen(function* () {
      const options = { challenge, purpose: "login", tokenHash } as const

      yield* issueChallenge(options)

      yield* db`UPDATE auth_challenges SET expires_at = unixepoch()`

      const response = yield* consumeChallenge(tokenHash, options).pipe(Effect.flip)

      expect(response._tag).toBe("Unauthorized")

      yield* issueChallenge({ ...options, tokenHash: new Uint8Array(32) })

      yield* checkRows("auth_challenges", 1)

      const issued = yield* consumeChallenge(new Uint8Array(32), options)

      expect(issued).toBe(challenge)
    }).pipe(withDatabase),
)
