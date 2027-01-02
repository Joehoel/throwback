import { TokenRequest } from "@throwback/platform/tokens"
import { Array as Arr, Schema, String as Str } from "effect"
import { Command } from "effect/ui"
import { HtmlSubscription } from "effect/ui/html"

import { CopyToken, RequestTokens } from "./tokens.command.ts"
import { Action, Message, Outcome, Tokens, type Model } from "./tokens.define.ts"
import { view } from "./tokens.view.ts"

const request = (action: typeof Action.Type) =>
  RequestTokens.make({ action }).pipe(
    Command.match({
      onFailure: (reason) => Message.Failed({ reason }),
      onSuccess: (outcome) => Message.Resolved({ outcome }),
    }),
  )

const initial: typeof Model.Type = {
  busy: false,
  confirming: null,
  creating: false,
  days: 30,
  error: "",
  name: "",
  notice: "",
  scopes: ["library:read"],
  secret: null,
  tokens: null,
}

const valid = Schema.is(TokenRequest)

export const TokensPage = Tokens.make({
  init: ($) => $.set({ ...initial, busy: true }).run(request(Action.List())),
  subscriptions: () => [HtmlSubscription.onVisibility((visible) => Message.Visibility({ visible }))],
  update: ($, message) => {
    const { busy, confirming, days, name, scopes, secret, tokens } = $.model

    if (busy && message._tag !== "Failed" && message._tag !== "Resolved") {
      return $.model
    }

    const reset = { ...initial, tokens }
    const dismiss = () => $.evolve({ error: "", notice: "", secret: null })

    return Message.match(message, {
      Cancel: () => reset,
      Confirm: ({ id }) => ({ ...reset, confirming: id }),
      Copied: ({ id, ok }) => {
        if (secret === null || id !== tokens?.[0]?.id) {
          return $.model
        }

        if (!ok) {
          return $.evolve({
            error: "Kopiëren is niet gelukt. Selecteer en kopieer het token zelf.",
            notice: "",
          })
        }

        return $.evolve({ error: "", notice: "Token gekopieerd." })
      },
      Copy: () => {
        if (secret === null || tokens?.[0] === undefined) {
          return $.model
        }

        return $.run(CopyToken.make({ id: tokens[0].id, secret }))
      },
      Days: ({ days }) => $.evolve({ days }),
      Dismiss: dismiss,
      Failed: ({ reason }) => $.evolve({ busy: false, error: reason, notice: "" }),
      Issue: () => {
        const input = { days, name: Str.trim(name), scopes }

        if (!valid(input)) {
          return $.evolve({ error: "Vul een naam in van maximaal 64 tekens." })
        }

        return $.evolve({ busy: true, error: "" }).run(request(Action.Issue({ request: input })))
      },
      Load: () => $.set({ ...initial, busy: true }).run(request(Action.List())),
      Name: ({ name }) => $.evolve({ error: "", name }),
      New: () => ({ ...reset, creating: true }),
      Resolved: ({ outcome }) =>
        Outcome.match(outcome, {
          Expired: () =>
            $.set(initial).emit({ account: null, notice: "Je sessie is verlopen. Log opnieuw in." }),
          Issued: ({ secret, token }) => ({ ...initial, secret, tokens: Arr.prepend(tokens ?? [], token) }),
          Loaded: ({ tokens }) => ({ ...initial, tokens }),
          Revoked: ({ id }) => ({
            ...initial,
            notice: "Het token is ingetrokken.",
            tokens: Arr.filter(tokens ?? [], (item) => item.id !== id),
          }),
        }),
      Revoke: () => {
        if (confirming === null) {
          return $.model
        }

        return $.evolve({ busy: true, error: "" }).run(request(Action.Revoke({ id: confirming })))
      },
      Toggle: ({ scope }) => {
        if (scope === "library:read") {
          return $.model
        }

        if (Arr.contains(scopes, scope)) {
          return $.evolve({ scopes: Arr.filter(scopes, (value) => value !== scope) })
        }

        return $.evolve({ scopes: Arr.append(scopes, scope) })
      },
      Visibility: ({ visible }) => {
        if (visible || secret === null) {
          return $.model
        }

        return dismiss()
      },
    })
  },
  view,
})
