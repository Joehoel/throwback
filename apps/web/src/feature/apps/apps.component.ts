import { Array as Arr } from "effect"
import { Command, Component } from "effect/ui"
import { HtmlCommand } from "effect/ui/html"

import { RequestApps } from "./apps.command.ts"
import { Action, ConnectedApps, controls, Message, Outcome } from "./apps.define.ts"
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
      Cancel: () => {
        if (confirming === null) {
          return $.model
        }

        return $.evolve(idle).run(HtmlCommand.focus(controls.revoke.at(confirming), () => Component.noop))
      },
      Confirm: ({ id }) =>
        $.evolve({ ...idle, confirming: id }).run(HtmlCommand.focus(controls.cancel, () => Component.noop)),
      Failed: ({ reason }) => {
        const failed = $.evolve({ busy: false, error: reason })

        if (confirming === null) {
          return failed
        }

        return failed.run(HtmlCommand.focus(controls.cancel, () => Component.noop))
      },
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
            }).run(HtmlCommand.focus(controls.notice, () => Component.noop)),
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
