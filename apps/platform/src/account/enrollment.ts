import { Effect, Schema } from "effect"

import { prove, requestOptions } from "../auth/assertion.ts"
import { challengeCookie, sessionCookie, takeChallengeCookie } from "../auth/cookies.ts"
import { creationOptions, prepareChallenge, verifyPasskey } from "../auth/passkeys.ts"
import { consumeChallenge } from "../data/challenges.ts"
import { decodeRow } from "../data/database.ts"
import type { Assertion, Attestation } from "../protocol/passkeys.ts"
import { changesFor } from "./changes.ts"
import { identity } from "./identity.ts"

const decodeHandle = decodeRow(Schema.Uint8ArrayFromBase64Url)

export const reauthenticate = Effect.fn("Enrollment.reauthenticate")(function* () {
  const sessionHash = yield* sessionCookie.read
  const { credentials } = yield* identity(sessionHash)
  const options = yield* requestOptions(credentials)

  return yield* prepareChallenge(options, { purpose: "reauthenticate", sessionHash })
})

export const authorize = Effect.fn("Enrollment.authorize")(function* (assertion: typeof Assertion.Type) {
  const sessionHash = yield* sessionCookie.read
  const token = yield* challengeCookie.read
  const challenge = yield* consumeChallenge(token, { purpose: "reauthenticate", sessionHash })
  const { accountId, credentials, displayName } = yield* identity(sessionHash)
  const proof = yield* prove(assertion, challenge, accountId)

  const account = yield* changesFor(sessionHash)

  yield* account.confirmKey(proof)

  const handle = yield* decodeHandle(accountId)
  const options = yield* creationOptions(displayName, new Uint8Array(handle), credentials)

  return yield* prepareChallenge(options, { purpose: "add", sessionHash })
})

export const enroll = Effect.fn("Enrollment.add")(function* (
  credential: typeof Attestation.Type,
  name: string,
) {
  const sessionHash = yield* sessionCookie.read
  const token = yield* takeChallengeCookie
  const challenge = yield* consumeChallenge(token, { purpose: "add", sessionHash })
  const key = yield* verifyPasskey(credential, challenge)

  const account = yield* changesFor(sessionHash)

  yield* account.addPasskey(key, name)
})
