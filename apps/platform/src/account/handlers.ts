import { Effect } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"

import { sessionCookie } from "../auth/cookies.ts"
import { api } from "../contract.ts"
import { getAccount } from "../data/sessions.ts"
import { listConnections, revokeConnection } from "../oauth/connections.ts"
import { changesFor } from "./changes.ts"
import { authorize, enroll, reauthenticate } from "./enrollment.ts"

const changes = Effect.flatMap(sessionCookie.read, changesFor)

export const accountHandlers = HttpApiBuilder.group(api, "account", (routes) =>
  routes
    .handle("listConnections", listConnections)
    .handle("revokeConnection", ({ params }) => revokeConnection(params.id))
    .handle(
      "listPasskeys",
      Effect.fn("Account.listPasskeys")(function* () {
        const token = yield* sessionCookie.read
        const account = yield* getAccount(token)

        if (account === null) {
          return yield* HttpApiError.Unauthorized.make({})
        }

        return account.passkeys
      }),
    )
    .handle("rename", ({ payload }) =>
      Effect.flatMap(changes, (account) => account.rename(payload.displayName)),
    )
    .handle("renamePasskey", ({ params, payload }) =>
      Effect.flatMap(changes, (account) => account.renamePasskey(params.id, payload.name)),
    )
    .handle("removePasskey", ({ params }) =>
      Effect.flatMap(changes, (account) => account.removePasskey(params.id)),
    )
    .handle("endOthers", () => Effect.flatMap(changes, (account) => account.revokeOthers()))
    .handle("reauthenticate", reauthenticate)
    .handle("authorize", ({ payload }) => authorize(payload))
    .handle("addPasskey", ({ payload }) => enroll(payload.credential, payload.name)),
)
