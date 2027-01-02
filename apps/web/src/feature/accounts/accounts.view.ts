import { Button, Container, Form, Heading, Link, Logo, Section, Text, TextField, VStack } from "@throwback/ui"
import { String as Str } from "effect"
import type { Html } from "effect/ui/html"

import { Guest, Routes } from "../../platform/routing/routes.define.ts"
import { Accounts, Action, Message, type Model } from "./accounts.define.ts"
import { feedback, nameField, profile } from "./profile.view.ts"

type H = Html.H<typeof Message.Type>

const register = (h: H, model: typeof Model.Type, notice: string) => {
  const { invitation, name: displayName } = model
  const busy = model.pending !== null

  return VStack(h, {
    children: [
      VStack(h, {
        align: "center",
        children: [
          Logo(h),
          Heading(h, { children: "Account aanmaken", level: 1, size: "display" }),
          Text(h, {
            children: "Vul je naam en code in. Maak daarna een passkey op dit apparaat.",
            tone: "muted",
          }),
        ],
        gap: "sm",
      }),
      Form(h, {
        children: [
          nameField({ h, label: "Je naam", model, name: "displayName" }),
          TextField(h, {
            disabled: busy,
            error: model.errors.invitation,
            label: "Uitnodigingscode",
            maxLength: 64,
            name: "invitation",
            onUpdate: (value) => Message.InvitationChanged({ value }),
            secret: true,
            value: invitation,
          }),
          feedback({ h, model, notice }),
          Button(h, {
            busy,
            icon: "fingerprint",
            label: "Passkey aanmaken",
            submit: true,
            tone: "primary",
          }),
        ],
        submit: Message.Run({
          action: Action.Register({ displayName: Str.trim(displayName), invitation: Str.trim(invitation) }),
        }),
      }),
      Link(h, {
        disabled: busy,
        href: Routes.Login.href(),
        icon: "back",
        label: "Terug naar inloggen",
        tone: "quiet",
      }),
    ],
  })
}

const login = (h: H, model: typeof Model.Type, notice: string) => {
  const busy = model.pending !== null

  return VStack(h, {
    children: [
      VStack(h, {
        align: "center",
        children: [
          Logo(h),
          Heading(h, { children: "Welkom terug", level: 1, size: "display" }),
          Text(h, {
            children: "Log in met je gezicht, vingerafdruk of de pincode van je apparaat.",
            tone: "muted",
          }),
        ],
        gap: "md",
      }),
      VStack(h, {
        children: [
          Button(h, {
            busy,
            icon: "fingerprint",
            label: "Inloggen met passkey",
            onPress: Message.Run({ action: Action.Login() }),
            tone: "primary",
          }),
          Link(h, {
            disabled: busy,
            href: Routes.Register.href(),
            label: "Ik heb een uitnodiging",
            tone: "quiet",
          }),
          feedback({ h, model, notice }),
        ],
        gap: "sm",
      }),
    ],
    gap: "lg",
  })
}

export const view = Accounts.view((h, model) => {
  const { account, notice, route } = h.props

  if (account !== null) {
    return profile({ account, h, model, notice, route })
  }

  const access = Guest.match(route, {
    Login: () => login(h, model, notice),
    Register: () => register(h, model, notice),
  })

  return Container(h, {
    centered: true,
    children: [Section(h, { children: [access], label: "Throwback", width: "access" })],
    fullScreen: true,
  })
})
