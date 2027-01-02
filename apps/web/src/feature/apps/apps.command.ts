import { Effect, Schema } from "effect"
import { HttpApiClientError, HttpApiError } from "effect/http-api"
import { Command } from "effect/ui"

import { connect, isRateLimited, type Client } from "../../platform/http/client.command.ts"
import { Action, Outcome } from "./apps.define.ts"

const request = Effect.fn("Apps.request")(function* ({ account }: Client, action: typeof Action.Type) {
  if (action._tag === "List") {
    return Outcome.Loaded({ apps: yield* account.listConnections() })
  }

  yield* account.revokeConnection({ params: { id: action.id } })

  return Outcome.Revoked({ id: action.id })
})

const explain = (error: unknown) => {
  if (isRateLimited(error)) {
    return "Te veel pogingen. Wacht een minuut en probeer het opnieuw."
  }

  return "Het verzoek is mislukt. Controleer je verbinding en probeer het opnieuw."
}

export class RequestApps extends Command.Service<RequestApps>()("Apps/Request", {
  args: { action: Action },
  error: Schema.String,
  success: Outcome,
}) {}

export const appCommands = RequestApps.toLayer(
  Effect.map(
    connect(),
    (client) =>
      ({ action }) =>
        request(client, action).pipe(
          Effect.catchIf(Schema.is(HttpApiError.Unauthorized), () => Effect.succeed(Outcome.Expired())),
          HttpApiClientError.wrap,
          Effect.mapError(explain),
        ),
  ),
)
