import { generateAuthenticationOptions, verifyAuthenticationResponse } from "@simplewebauthn/server"
import { Effect } from "effect"
import { HttpApiError } from "effect/http-api"

import { findCredential } from "../data/sessions.ts"
import { type Assertion, RequestOptions } from "../protocol/passkeys.ts"
import { optionsFor, verify } from "./policy.ts"

const generate = optionsFor(RequestOptions)

export const requestOptions = Effect.fn("Passkeys.requestOptions")(
  (allowCredentials: Array<{ id: string }>) =>
    generate((options) =>
      generateAuthenticationOptions({
        ...options,
        allowCredentials,
        userVerification: "required",
      }),
    ),
)

export const prove = Effect.fn("Passkeys.prove")(function* (
  response: typeof Assertion.Type,
  expectedChallenge: string,
  accountId?: string,
) {
  const credential = yield* findCredential(response.id)
  const { userHandle } = response.response

  if (
    (accountId ?? userHandle) !== credential.accountId ||
    (userHandle !== undefined && userHandle !== credential.accountId)
  ) {
    return yield* HttpApiError.Unauthorized.make({})
  }

  const result = yield* verify((options) =>
    verifyAuthenticationResponse({
      ...options,
      credential,
      expectedChallenge,
      response,
    }),
  )

  if (!result.verified || result.authenticationInfo.credentialID !== credential.id) {
    return yield* HttpApiError.Unauthorized.make({})
  }

  return { ...credential, newCounter: result.authenticationInfo.newCounter }
})
