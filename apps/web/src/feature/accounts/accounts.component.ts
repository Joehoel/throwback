import { RegistrationRequest } from "@throwback/platform/contract"
import { Name } from "@throwback/platform/passkeys"
import { Schema, pipe } from "effect"
import { Command } from "effect/ui"

import { RequestAccount } from "./accounts.command.ts"
import { Accounts, Action, Message, Outcome, findPasskey } from "./accounts.define.ts"
import { view } from "./accounts.view.ts"

const command = (action: typeof Action.Type) =>
  RequestAccount.make({ action }).pipe(
    Command.match({
      onFailure: (reason) => Message.Failed({ reason }),
      onSuccess: (outcome) => Message.Resolved({ outcome }),
    }),
  )

const valid = Schema.is(Name)
const validInvitation = Schema.is(RegistrationRequest.fields.invitation)

const validate = (action: typeof Action.Type) => {
  if (("displayName" in action && !valid(action.displayName)) || ("name" in action && !valid(action.name))) {
    return { name: "Vul een naam in van maximaal 64 tekens." }
  }

  if (action._tag === "Register" && !validInvitation(action.invitation)) {
    return { invitation: "Plak de volledige uitnodigingscode van 32 tekens." }
  }

  return null
}

export const AccountPage = Accounts.make({
  init: ({ props }) => {
    let name = ""

    if (props.route._tag === "ChangeName") {
      name = props.account?.displayName ?? ""
    }

    if (props.route._tag === "Passkey") {
      const { id } = props.route.params

      name = pipe(props.account, findPasskey(id))?.name ?? ""
    }

    return { confirming: false, errors: {}, invitation: "", name, options: null, pending: null }
  },
  update: ($, message) =>
    Message.match(message, {
      ConfirmRemove: () => $.evolve({ confirming: true, errors: {} }),
      Failed: ({ reason }) => $.evolve({ errors: { request: reason }, options: null, pending: null }),
      InvitationChanged: ({ value }) =>
        $.evolve({ errors: { name: $.model.errors.name }, invitation: value }),
      NameChanged: ({ value }) =>
        $.evolve({ errors: { invitation: $.model.errors.invitation }, name: value }),
      Resolved: ({ outcome }) =>
        Outcome.match(outcome, {
          Authorized: ({ name, options }) => $.evolve({ name, options, pending: null }),
          Done: ({ account, notice }) =>
            $.evolve({ invitation: "", options: null, pending: null }).emit({ account, notice }),
        }),
      Run: ({ action }) => {
        if ($.model.pending !== null) {
          return $.model
        }

        const errors = validate(action)

        if (errors !== null) {
          return $.evolve({ errors })
        }

        return $.evolve({ errors: {}, pending: action._tag }).run(command(action))
      },
    }),
  view,
})
