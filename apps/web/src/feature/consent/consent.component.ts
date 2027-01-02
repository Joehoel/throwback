import { Array as Arr } from "effect"
import { Command, Router } from "effect/ui"

import { toggleScope } from "../../platform/application/access.define.ts"
import { RequestConsent } from "./consent.command.ts"
import { Action, Authorization, Message, Outcome } from "./consent.define.ts"
import { view } from "./consent.view.ts"

const send = (id: string, action: typeof Action.Type) =>
  RequestConsent.make({ action, id }).pipe(
    Command.match({
      onFailure: (reason) => Message.Failed({ reason }),
      onSuccess: (outcome) => Message.Resolved({ outcome }),
    }),
  )

export const ConsentPage = Authorization.make({
  init: ($) =>
    $.set({ error: "", pending: "Open", request: null, scopes: ["library:read"] }).run(
      send($.props.id, Action.Open()),
    ),
  update: ($, message) => {
    const { pending, request, scopes } = $.model

    if (pending !== null && message._tag !== "Failed" && message._tag !== "Resolved") {
      return $.model
    }

    const run = (action: typeof Action.Type) =>
      $.evolve({ error: "", pending: action._tag }).run(send($.props.id, action))

    return Message.match(message, {
      Approve: () => run(Action.Approve({ scopes })),
      Deny: () => run(Action.Deny()),
      Failed: ({ reason }) => $.evolve({ error: reason, pending: null }),
      Open: () => run(Action.Open()),
      Resolved: ({ outcome }) =>
        Outcome.match(outcome, {
          Closed: () => $.evolve({ pending: null, request: null }),
          Expired: () =>
            $.evolve({ pending: null, request: null }).emit({
              account: null,
              notice: "Je sessie is verlopen. Log opnieuw in en start de koppeling opnieuw in de app.",
            }),
          Loaded: ({ request }) => $.evolve({ pending: null, request }),
          Redirect: ({ redirectTo }) =>
            $.evolve({ pending: "Done", request: null }).run(
              Router.Load.make({ href: redirectTo }).pipe(Command.asNoop),
            ),
        }),
      Toggle: ({ scope }) => {
        if (request === null || !Arr.contains(request.scopes, scope)) {
          return $.model
        }

        return $.evolve({ scopes: toggleScope({ scope, scopes }) })
      },
    })
  },
  view,
})
