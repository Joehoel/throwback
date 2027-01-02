import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { api } from "../contract.ts"
import { consumeChallenge } from "../data/challenges.ts"
import { getAccount, login, logout } from "../data/sessions.ts"
import { prove, requestOptions } from "./assertion.ts"
import { challengeCookie, sessionCookie, takeChallengeCookie } from "./cookies.ts"
import { prepareChallenge } from "./passkeys.ts"

const currentSession = sessionCookie.read.pipe(Effect.catchTag("Unauthorized", () => Effect.succeed(null)))

export const sessionHandlers = HttpApiBuilder.group(api, "authentication", (routes) =>
  routes
    .handle(
      "options",
      Effect.fn("Login.options")(function* () {
        const options = yield* requestOptions([])

        return yield* prepareChallenge(options, { purpose: "login" })
      }),
    )
    .handle(
      "verify",
      Effect.fn("Login.verify")(function* ({ payload }) {
        const token = yield* takeChallengeCookie
        const challenge = yield* consumeChallenge(token, { purpose: "login" })
        const proof = yield* prove(payload, challenge)
        const session = yield* sessionCookie.create

        yield* login(proof, session.tokenHash)

        yield* session.send
      }),
    )
    .handle(
      "session",
      Effect.fn("Login.session")(function* () {
        const token = yield* currentSession

        if (token === null) {
          return null
        }

        const account = yield* getAccount(token)

        if (account === null) {
          yield* sessionCookie.clear
        }

        return account
      }),
    )
    .handle(
      "logout",
      Effect.fn("Login.logout")(function* () {
        const token = yield* currentSession

        if (token !== null) {
          yield* logout(token)
        }

        yield* sessionCookie.clear

        yield* challengeCookie.clear
      }),
    ),
)
