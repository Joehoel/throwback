import { RequestId } from "@throwback/platform/oauth"
import { Effect, Schema } from "effect"
import { HttpApiClientError, HttpApiError } from "effect/http-api"
import { Command } from "effect/ui"

import { connect, isRateLimited, type Client } from "../../platform/http/client.command.ts"
import { confirmPasskey } from "../../platform/http/passkey.command.ts"
import { Action, Outcome } from "./consent.define.ts"

const request = Effect.fn("Consent.request")(function* (
  { oauth }: Client,
  id: string,
  action: typeof Action.Type,
) {
  const params = { id }

  switch (action._tag) {
    case "Open":
      return Outcome.Loaded({ request: yield* oauth.open({ params, payload: {} }) })
    case "Approve": {
      const options = yield* oauth.options({ params, payload: { scopes: action.scopes } })
      const payload = yield* confirmPasskey(options)

      return yield* oauth.approve({ params, payload }).pipe(Effect.map(Outcome.Redirect))
    }
    case "Deny":
      return yield* oauth.deny({ params, payload: {} }).pipe(Effect.map(Outcome.Redirect))
  }
})

const explain = (error: unknown) => {
  if (typeof error === "string") {
    return error
  }

  if (Schema.is(HttpApiError.Conflict)(error)) {
    return "Je hebt al 20 koppelingen. Trek eerst de toegang van een andere app in."
  }

  if (isRateLimited(error)) {
    return "Te veel pogingen. Wacht een minuut en probeer het opnieuw."
  }

  return "De aanvraag kon niet worden verwerkt. Probeer het opnieuw."
}

export class RequestConsent extends Command.Service<RequestConsent>()("Consent/Request", {
  args: { action: Action, id: RequestId },
  error: Schema.String,
  success: Outcome,
}) {}

const checkSession = Schema.is(Schema.Union([HttpApiError.Gone, HttpApiError.Unauthorized]))

export const consentCommands = RequestConsent.toLayer(
  Effect.map(
    connect(),
    (client) =>
      ({ action, id }) =>
        request(client, id, action).pipe(
          Effect.catchIf(checkSession, (error) =>
            Effect.gen(function* () {
              const session = yield* client.authentication.session()

              if (session === null) {
                return Outcome.Expired()
              }

              if (error._tag === "Gone") {
                return Outcome.Closed()
              }

              return yield* Effect.fail("Je passkey kon niet worden gecontroleerd. Probeer het opnieuw.")
            }),
          ),
          HttpApiClientError.wrap,
          Effect.mapError(explain),
        ),
  ),
)
