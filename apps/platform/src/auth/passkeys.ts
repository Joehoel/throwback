import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server"
import { Effect } from "effect"
import { HttpApiError } from "effect/http-api"

import { issueChallenge, type ChallengePurpose } from "../data/challenges.ts"
import { type Attestation, CreationOptions } from "../protocol/passkeys.ts"
import { challengeCookie } from "./cookies.ts"
import { optionsFor, verify } from "./policy.ts"

export const prepareChallenge = Effect.fn("Passkeys.prepareChallenge")(function* <
  A extends { challenge: string },
>(options: A, purpose: ChallengePurpose) {
  const { send, tokenHash } = yield* challengeCookie.create

  yield* issueChallenge({ ...purpose, challenge: options.challenge, tokenHash })

  yield* send

  return options
})

const generate = optionsFor(CreationOptions)

export const creationOptions = Effect.fn("Passkeys.creationOptions")(
  (displayName: string, userID?: Uint8Array<ArrayBuffer>, excludeCredentials: Array<{ id: string }> = []) =>
    generate((options) =>
      generateRegistrationOptions({
        ...options,
        attestationType: "none",
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        excludeCredentials,
        rpName: "Throwback",
        userDisplayName: displayName,
        userID,
        userName: displayName,
      }),
    ),
)

export const verifyPasskey = Effect.fn("Passkeys.verify")(function* (
  response: typeof Attestation.Type,
  expectedChallenge: string,
) {
  const result = yield* verify((options) =>
    verifyRegistrationResponse({
      ...options,
      expectedChallenge,
      requireUserPresence: true,
      response,
    }),
  )

  if (
    !result.verified ||
    result.registrationInfo.credential.id !== response.id ||
    response.clientExtensionResults.credProps?.rk === false
  ) {
    return yield* HttpApiError.Unauthorized.make({})
  }

  return result.registrationInfo.credential
})
