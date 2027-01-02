import { Button, Heading, Link, Notice, Text, VStack } from "@throwback/ui"
import type { Html } from "effect/ui/html"

import { scopeChoices } from "../../platform/application/access.view.ts"
import { accountPage, accountPanel } from "../../platform/application/layout.view.ts"
import { Routes } from "../../platform/routing/routes.define.ts"
import { Authorization, Message, type Model } from "./consent.define.ts"

const content = (h: Html.H<typeof Message.Type>, { error, pending, request, scopes }: typeof Model.Type) => {
  if (pending === "Open") {
    return Notice(h, { children: "Aanvraag controleren…", tone: "muted" })
  }

  if (pending === "Done") {
    return Notice(h, { children: "Je keuze is verwerkt. Je kunt dit venster sluiten.", tone: "success" })
  }

  if (request === null) {
    if (error !== "") {
      return VStack(h, {
        children: [
          Notice(h, { children: error, tone: "error" }),
          Button(h, { icon: "refresh", label: "Opnieuw proberen", onPress: Message.Open() }),
        ],
      })
    }

    return Notice(h, {
      children: "Deze aanvraag is niet meer geldig. Start de koppeling opnieuw in de app.",
      tone: "error",
    })
  }

  const busy = pending !== null

  return accountPanel({
    children: [
      VStack(h, {
        children: [
          Heading(h, { children: request.name + " vraagt toegang", level: 2 }),
          Text(h, {
            children:
              "Je bent ingelogd als " +
              request.account +
              ". Na je keuze ga je terug naar " +
              request.host +
              ".",
            tone: "muted",
          }),
        ],
        gap: "xs",
      }),
      VStack(h, {
        children: [
          scopeChoices({
            available: request.scopes,
            busy,
            h,
            selected: scopes,
            toggle: (scope) => Message.Toggle({ scope }),
          }),
          Text(h, {
            children: "De app kan van alle foto’s de gegevens lezen, ook de locatie.",
            size: "detail",
            tone: "muted",
          }),
        ],
        gap: "xs",
      }),
      Text(h, {
        children: "Je kunt de toegang altijd intrekken. Na 90 dagen zonder vernieuwing vervalt de koppeling.",
        size: "detail",
        tone: "muted",
      }),
      VStack(h, {
        children: [
          error !== "" && Notice(h, { children: error, tone: "error" }),
          Button(h, {
            busy: pending === "Approve",
            disabled: busy,
            icon: "fingerprint",
            label: "Toestaan met passkey",
            onPress: Message.Approve(),
            tone: "primary",
          }),
          Button(h, {
            busy: pending === "Deny",
            disabled: busy,
            label: "Weigeren",
            onPress: Message.Deny(),
            tone: "quiet",
          }),
        ],
        gap: "xs",
      }),
    ],
    h,
  })
}

export const view = Authorization.view((h, model) =>
  accountPage({
    action: Link(h, { href: Routes.Account.href(), icon: "back", label: "Je account", tone: "quiet" }),
    children: [content(h, model)],
    h,
    title: "App koppelen",
  }),
)
