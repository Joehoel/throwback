import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { api } from "../contract.ts"
import { consumeRegistration } from "../data/challenges.ts"
import { register } from "../data/registration.ts"
import { sessionCookie, takeChallengeCookie } from "./cookies.ts"
import { hash } from "./crypto.ts"
import { creationOptions, prepareChallenge, verifyPasskey } from "./passkeys.ts"

export const registrationHandlers = HttpApiBuilder.group(api, "registration", (routes) =>
  routes
    .handle(
      "options",
      Effect.fn("Registration.options")(function* ({ payload }) {
        const invitationHash = yield* hash(payload.invitation)
        const options = yield* creationOptions(payload.displayName)

        return yield* prepareChallenge(options, {
          displayName: payload.displayName,
          invitationHash,
          purpose: "register",
          userHandle: options.user.id,
        })
      }),
    )
    .handle(
      "verify",
      Effect.fn("Registration.verify")(function* ({ payload }) {
        const pending = yield* takeChallengeCookie.pipe(Effect.flatMap(consumeRegistration))
        const credential = yield* verifyPasskey(payload, pending.challenge)
        const session = yield* sessionCookie.create

        yield* register({
          credential,
          displayName: pending.displayName,
          invitationHash: pending.invitationHash,
          sessionHash: session.tokenHash,
          userHandle: pending.userHandle,
        })

        yield* session.send
      }),
    ),
)
