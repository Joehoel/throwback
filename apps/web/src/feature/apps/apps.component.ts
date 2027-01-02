import { Array as Arr } from "effect"
import { Command } from "effect/ui"

import { RequestApps } from "./apps.command.ts"
import { Action, ConnectedApps, Message, Outcome } from "./apps.define.ts"
import { view } from "./apps.view.ts"

const request = (action: typeof Action.Type) =>
  RequestApps.make({ action }).pipe(
    Command.match({
      onFailure: (reason) => Message.Failed({ reason }),
      onSuccess: (outcome) => Message.Resolved({ outcome }),
    }),
  )

const idle = { busy: false, confirming: null, error: "", notice: "" }

export const AppsPage = ConnectedApps.make({
  init: ($) => $.set({ ...idle, apps: null, busy: true }).run(request(Action.List())),
  update: ($, message) => {
    const { apps, busy, confirming } = $.model

    if (busy && message._tag !== "Resolved" && message._tag !== "Failed") {
      return $.model
    }

    return Message.match(message, {
      Cancel: () => $.evolve(idle),
      Confirm: ({ id }) => $.evolve({ ...idle, confirming: id }),
      Failed: ({ reason }) => $.evolve({ busy: false, error: reason }),
      Load: () => $.evolve({ ...idle, busy: true }).run(request(Action.List())),
      Resolved: ({ outcome }) =>
        Outcome.match(outcome, {
          Expired: () =>
            $.set({ ...idle, apps: null }).emit({
              account: null,
              notice: "Je sessie is verlopen. Log opnieuw in.",
            }),
          Loaded: ({ apps }) => $.set({ ...idle, apps }),
          Revoked: ({ id }) =>
            $.set({
              ...idle,
              apps: Arr.filter(apps ?? [], (app) => app.id !== id),
              notice: "Toegang ingetrokken.",
            }),
        }),
      Revoke: () => {
        if (confirming === null || !Arr.some(apps ?? [], ({ id }) => id === confirming)) {
          return $.model
        }

        return $.evolve({ busy: true, error: "" }).run(request(Action.Revoke({ id: confirming })))
      },
    })
  },
  view,
})
