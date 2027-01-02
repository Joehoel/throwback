import { Month } from "@throwback/platform/onedrive"
import { Array as Arr, Schema, String as Str } from "effect"
import { Command, Router } from "effect/ui"

import { Routes } from "../../platform/routing/routes.define.ts"
import { RequestDrive } from "./onedrive.command.ts"
import { Action, Message, OneDrive, Outcome, type Model } from "./onedrive.define.ts"
import { view } from "./onedrive.view.ts"

const validMonth = Schema.is(Month)

const command = (action: typeof Action.Type) =>
  RequestDrive.make({ action }).pipe(
    Command.match({
      onFailure: (problem) => Message.Failed({ problem }),
      onSuccess: (outcome) => Message.Resolved({ outcome }),
    }),
  )

const pageHistory = ({ action, pages }: typeof Model.Type) => {
  if (!("cursor" in action) || action.cursor === null) {
    return [null]
  }

  if (pages.at(-2) === action.cursor) {
    return Arr.dropRight(pages, 1)
  }

  if (pages.at(-1) === action.cursor) {
    return pages
  }

  return Arr.append(pages, action.cursor)
}

export const OneDrivePage = OneDrive.make({
  init: ($) => {
    const { route } = $.props
    let action: typeof Action.Type = Action.Status()
    let month = ""

    if (route._tag === "OneDriveFolders") {
      action = Action.Browse({ cursor: null, id: route.search.id ?? null })
    }

    if (route._tag === "OneDrive") {
      month = route.search.month ?? ""
    }

    return $.set({
      action,
      busy: true,
      connection: null,
      folders: null,
      month,
      pages: [null],
      preview: null,
      problem: null,
    }).run(command(action))
  },
  update: ($, message) => {
    const start = (action: typeof Action.Type) =>
      $.evolve({ action, busy: true, problem: null }).run(command(action))

    return Message.match(message, {
      Failed: ({ problem }) => {
        if (problem === "expired") {
          return $.evolve({ busy: false, connection: null, folders: null, preview: null }).emit({
            account: null,
            notice: "Je sessie is verlopen. Log opnieuw in.",
          })
        }

        if (problem === "changed" || problem === "missing" || problem === "consent") {
          return $.evolve({ busy: false, folders: null, preview: null, problem })
        }

        return $.evolve({ busy: false, problem })
      },
      Filter: () => {
        if ($.model.busy) {
          return $.model
        }

        const month = Str.trim($.model.month)

        if (Str.isNonEmpty(month) && !validMonth(month)) {
          return $.evolve({ problem: "month" })
        }

        const { route } = $.props

        if (route._tag === "OneDrive" && month === (route.search.month ?? "")) {
          return start(Action.Preview({ cursor: null, month: month || null }))
        }

        if (Str.isEmpty(month)) {
          return $.run(Router.push(Routes, Routes.OneDrive()).pipe(Command.asNoop))
        }

        return $.run(Router.push(Routes, Routes.OneDrive({ search: { month } })).pipe(Command.asNoop))
      },
      MonthChanged: ({ value }) => $.evolve({ month: value, problem: null }),
      Resolved: ({ outcome }) =>
        Outcome.match(outcome, {
          Connection: ({ connection }) => {
            if (
              $.props.route._tag === "OneDrive" &&
              connection._tag === "Linked" &&
              connection.folder !== null
            ) {
              const action = Action.Preview({ cursor: null, month: $.model.month || null })

              return $.evolve({ action, connection }).run(command(action))
            }

            return $.evolve({ busy: false, connection })
          },
          Folders: ({ folders }) => $.evolve({ busy: false, folders, pages: pageHistory($.model) }),
          Photos: ({ preview }) => $.evolve({ busy: false, pages: pageHistory($.model), preview }),
          Redirect: ({ url }) =>
            $.evolve({ busy: false }).run(Router.Load.make({ href: url }).pipe(Command.asNoop)),
          Saved: ({ result }) =>
            $.run(Router.replace(Routes, Routes.OneDrive({ search: { result } })).pipe(Command.asNoop)),
        }),
      Run: ({ action }) => {
        if ($.model.busy) {
          return $.model
        }

        return start(action)
      },
    })
  },
  view,
})
