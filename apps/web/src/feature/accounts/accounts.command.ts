import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
} from "@simplewebauthn/browser"
import { Session } from "@throwback/platform/contract"
import { Effect, Layer, Schema } from "effect"
import { HttpApiClientError, HttpApiError } from "effect/http-api"
import { Command } from "effect/ui"

import { connect, isRateLimited, type Client } from "../../platform/http/client.command.ts"
import { Action, Outcome } from "./accounts.define.ts"

const promptPasskey = <A>(operation: () => Promise<A>) =>
  Effect.suspend(() => {
    if (!browserSupportsWebAuthn()) {
      return Effect.fail("Deze browser ondersteunt geen passkeys. Open Throwback in een recente browser.")
    }

    return Effect.tryPromise({
      catch: (cause) => {
        if (cause instanceof Error && cause.name === "InvalidStateError") {
          return "Deze passkey bestaat al. Kies een ander apparaat of een andere wachtwoordmanager."
        }

        if (cause instanceof Error && cause.name === "NotSupportedError") {
          return "Op dit apparaat kun je geen passkey gebruiken. Probeer een ander apparaat."
        }

        return "De verificatie is geannuleerd of verlopen. Probeer het opnieuw."
      },
      try: operation,
    }).pipe(Effect.onInterrupt(() => Effect.sync(() => WebAuthnAbortService.cancelCeremony())))
  })

const run = Effect.fn("Accounts.run")(function* (
  { account, authentication, registration }: Client,
  action: typeof Action.Type,
) {
  let notice = ""

  switch (action._tag) {
    case "Login": {
      const optionsJSON = yield* authentication.options({ payload: {} })
      const payload = yield* promptPasskey(() => startAuthentication({ optionsJSON }))

      yield* authentication.verify({ payload })

      break
    }
    case "Register": {
      const optionsJSON = yield* registration.options({
        payload: { displayName: action.displayName, invitation: action.invitation },
      })

      const payload = yield* promptPasskey(() => startRegistration({ optionsJSON }))

      yield* registration.verify({ payload })

      notice = "Je account is aangemaakt."

      break
    }
    case "Logout":
      yield* authentication.logout({ payload: {} })

      return Outcome.Done({ account: null, notice: "Je bent uitgelogd." })
    case "Rename":
      yield* account.rename({ payload: { displayName: action.displayName } })

      notice = "Je naam is gewijzigd."

      break
    case "RenameKey":
      yield* account.renamePasskey({ params: { id: action.id }, payload: { name: action.name } })

      notice = "De naam van je passkey is gewijzigd."

      break
    case "Remove":
      yield* account.removePasskey({ params: { id: action.id } })

      notice = "De passkey is verwijderd."

      break
    case "EndOthers":
      yield* account.endOthers({ payload: {} })

      notice = "Je bent op alle andere apparaten uitgelogd."

      break
    case "Authorize": {
      const optionsJSON = yield* account.reauthenticate({ payload: {} })
      const payload = yield* promptPasskey(() => startAuthentication({ optionsJSON }))
      const options = yield* account.authorize({ payload })

      return Outcome.Authorized({ name: action.name, options })
    }
    case "Enroll": {
      const credential = yield* promptPasskey(() => startRegistration({ optionsJSON: action.options }))

      yield* account.addPasskey({ payload: { credential, name: action.name } })

      notice = "Je nieuwe passkey is toegevoegd."

      break
    }
  }

  const session = yield* authentication.session()

  return Outcome.Done({ account: session, notice })
})

const unauthorized = Schema.is(HttpApiError.Unauthorized)

const explain = (action: typeof Action.Type) => (error: unknown) => {
  if (typeof error === "string") {
    return error
  }

  if (action._tag === "Register" && Schema.is(HttpApiError.Forbidden)(error)) {
    return "Deze uitnodiging is ongeldig, verlopen of al gebruikt."
  }

  if (Schema.is(HttpApiError.Conflict)(error)) {
    return "Deze wijziging is niet meer mogelijk. Vernieuw de pagina en probeer het opnieuw."
  }

  if (unauthorized(error)) {
    if (action._tag === "Login") {
      return "Inloggen is niet gelukt. Kies een andere passkey als je er meer hebt, of probeer het opnieuw."
    }

    if (action._tag === "Register" || action._tag === "Enroll") {
      return "Throwback kon deze passkey niet bevestigen. Probeer het opnieuw. De mislukte passkey kan nog in je wachtwoordmanager staan."
    }

    return "De verificatie is verlopen of mislukt. Probeer het opnieuw."
  }

  if (isRateLimited(error)) {
    return "Te veel pogingen. Wacht een minuut en probeer het opnieuw."
  }

  return "Throwback is even niet bereikbaar. Controleer je verbinding en probeer het opnieuw."
}

const checkSession = (client: Client, action: typeof Action.Type) =>
  Effect.catchIf(unauthorized, (error) => {
    if (action._tag === "Login" || action._tag === "Register") {
      return Effect.fail(error)
    }

    return Effect.gen(function* () {
      const session = yield* client.authentication.session()

      if (session !== null) {
        return yield* error
      }

      return Outcome.Done({ account: null, notice: "Je sessie is verlopen. Log opnieuw in." })
    })
  })

export class RestoreSession extends Command.Service<RestoreSession>()("Accounts/Session", {
  error: Schema.Void,
  success: Session,
}) {}

export class RequestAccount extends Command.Service<RequestAccount>()("Accounts/Request", {
  args: { action: Action },
  error: Schema.String,
  success: Outcome,
}) {}

export const accountCommands = Layer.unwrap(
  Effect.gen(function* () {
    const client = yield* connect()

    return Layer.merge(
      RestoreSession.toLayer(() => client.authentication.session().pipe(Effect.mapError(() => undefined))),
      RequestAccount.toLayer(({ action }) =>
        run(client, action).pipe(
          checkSession(client, action),
          HttpApiClientError.wrap,
          Effect.mapError(explain(action)),
        ),
      ),
    )
  }),
)
