import { Effect, Match, Schema } from "effect"
import { HttpApiClientError, HttpApiError } from "effect/http-api"
import { Command } from "effect/ui"

import { connect, isRateLimited, type Client } from "../../platform/http/client.command.ts"
import { Action, Outcome, Problem } from "./onedrive.define.ts"

const request = Effect.fn("OneDrive.request")(function* ({ onedrive }: Client, action: typeof Action.Type) {
  switch (action._tag) {
    case "Status":
      return Outcome.Connection({ connection: yield* onedrive.status() })
    case "Connect":
      return yield* onedrive.connect({ payload: {} }).pipe(Effect.map(Outcome.Redirect))
    case "Disconnect":
      yield* onedrive.disconnect()

      return Outcome.Saved({ result: "disconnected" })
    case "Browse":
      return Outcome.Folders({
        folders: yield* onedrive.folders({ payload: { cursor: action.cursor, id: action.id } }),
      })
    case "Preview":
      return Outcome.Photos({
        preview: yield* onedrive.preview({ payload: { cursor: action.cursor, month: action.month } }),
      })
    case "Select":
      yield* onedrive.select({ payload: { id: action.id } })

      return Outcome.Saved({ result: "selected" })
  }
})

const explain = Match.type<unknown>().pipe(
  Match.withReturnType<typeof Problem.Type>(),
  Match.when(Schema.is(HttpApiError.Unauthorized), () => "expired"),
  Match.when(Schema.is(HttpApiError.Forbidden), () => "consent"),
  Match.when(Schema.is(HttpApiError.NotFound), () => "missing"),
  Match.when(Schema.is(HttpApiError.Conflict), () => "changed"),
  Match.when(isRateLimited, () => "busy"),
  Match.orElse(() => "offline"),
)

export class RequestDrive extends Command.Service<RequestDrive>()("OneDrive/Request", {
  args: { action: Action },
  error: Problem,
  success: Outcome,
}) {}

export const driveCommands = RequestDrive.toLayer(
  Effect.map(
    connect({ timeout: "45 seconds" }),
    (client) =>
      ({ action }) =>
        request(client, action).pipe(HttpApiClientError.wrap, Effect.mapError(explain)),
  ),
)
