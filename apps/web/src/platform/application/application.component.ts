import { Schema } from "effect"
import { Command, Head, Router } from "effect/ui"

import { RestoreSession } from "../../feature/accounts/accounts.command.ts"
import { Guest, Protected, Routes, titles } from "../routing/routes.define.ts"
import { Application, Message } from "./application.define.ts"
import { view } from "./application.view.ts"

const restore = RestoreSession.make().pipe(
  Command.match({
    onFailure: () => Message.Offline(),
    onSuccess: (account) => Message.Restored({ account }),
  }),
)

const isGuest = Schema.is(Guest)
const isMember = Schema.is(Protected)
const needsSession = (route: typeof Routes.Type) => isGuest(route) || isMember(route)
const replace = (route: typeof Routes.Type) => Router.replace(Routes, route).pipe(Command.asNoop)

export const App = Application.make({
  head: ({ model }) => [Head.title(titles[model.route._tag] + " – Throwback")],
  init: ($) => {
    const { route } = $.props
    const initial = $.set({ account: null, notice: "", returnTo: null, route, status: "idle" })

    if (needsSession(route)) {
      return initial.evolve({ status: "checking" }).run(restore)
    }

    return initial
  },
  subscriptions: ({ model }) => [
    Router.subscription(Routes, model.route, (route, location) =>
      Message.Changed({ replaced: location.action === "replace", route }),
    ),
    model.status === "checking" && Router.unsettled,
  ],
  update: ($, message) => {
    const guard = (fields: Partial<typeof $.model>) => {
      const next = $.set({ ...$.model, ...fields })
      const { account, route, status } = next.model

      if (status === "idle" && needsSession(route)) {
        return next.evolve({ status: "checking" }).run(restore)
      }

      if (status === "ready" && isMember(route) && account === null) {
        return next.evolve({ returnTo: route }).run(replace(Routes.Login()))
      }

      if (status === "ready" && isGuest(route) && account !== null) {
        return next.run(replace(Routes.Account()))
      }

      return next
    }

    return Message.match(message, {
      Changed: ({ replaced, route }) => {
        if (replaced) {
          return guard({ route })
        }

        return guard({ notice: "", returnTo: null, route })
      },
      Offline: () => $.evolve({ status: "offline" }),
      Restored: ({ account }) => guard({ account, status: "ready" }),
      Retry: () => $.evolve({ status: "checking" }).run(restore),
      Saved: ({ account, notice }) => {
        const next = $.evolve({ account, notice, returnTo: null })

        if (account === null) {
          return next.run(replace(Routes.Login()))
        }

        return next.run(replace($.model.returnTo ?? Routes.Account()))
      },
    })
  },
  view,
})
