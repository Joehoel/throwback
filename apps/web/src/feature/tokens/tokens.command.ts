import { Effect, Redacted, Schema } from "effect"
import { HttpApiClientError, HttpApiError } from "effect/http-api"
import { Command } from "effect/ui"

import { connect, isRateLimited, type Client } from "../../platform/http/client.command.ts"
import { confirmPasskey } from "../../platform/http/passkey.command.ts"
import { Action, Message, Outcome, secret } from "./tokens.define.ts"

const request = Effect.fn("Tokens.request")(function* ({ tokens }: Client, action: typeof Action.Type) {
  switch (action._tag) {
    case "List":
      return Outcome.Loaded({ tokens: yield* tokens.list() })
    case "Issue": {
      const options = yield* tokens.options({ payload: action.request })
      const payload = yield* confirmPasskey(options)
      const issued = yield* tokens.issue({ payload })

      return Outcome.Issued(issued)
    }
    case "Revoke":
      yield* tokens.revoke({ params: { id: action.id } })

      return Outcome.Revoked({ id: action.id })
  }
})

const explain = (error: unknown) => {
  if (typeof error === "string") {
    return error
  }

  if (isRateLimited(error)) {
    return "Te veel pogingen. Wacht een minuut en probeer het opnieuw."
  }

  if (Schema.is(HttpApiError.Conflict)(error)) {
    return "Controleer je passkey en of je minder dan 20 actieve tokens hebt."
  }

  return "Het verzoek is mislukt. Vernieuw de pagina om je actieve tokens te controleren."
}

export class RequestTokens extends Command.Service<RequestTokens>()("Tokens/Request", {
  args: { action: Action },
  error: Schema.String,
  success: Outcome,
}) {}

export const tokenCommands = RequestTokens.toLayer(
  Effect.map(
    connect(),
    (client) =>
      ({ action }) =>
        request(client, action).pipe(
          Effect.catchIf(Schema.is(HttpApiError.Unauthorized), () =>
            Effect.flatMap(client.authentication.session(), (session) => {
              if (session === null) {
                return Effect.succeed(Outcome.Expired())
              }

              return Effect.fail("De verificatie is verlopen of mislukt. Probeer het opnieuw.")
            }),
          ),
          HttpApiClientError.wrap,
          Effect.mapError(explain),
        ),
  ),
)

export const CopyToken = Command.make(
  "Tokens/Copy",
  { args: { id: Schema.String, secret } },
  ({ id, secret }) =>
    Effect.tryPromise({
      catch: () => "ClipboardUnavailable",
      try: () => navigator.clipboard.writeText(Redacted.value(secret)),
    }).pipe(
      Effect.isSuccess,
      Effect.map((ok) => Message.Copied({ id, ok })),
    ),
)
