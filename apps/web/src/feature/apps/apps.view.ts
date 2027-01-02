import type { Connection } from "@throwback/platform/oauth"
import { Button, Heading, Link, Notice, Text, VStack } from "@throwback/ui"
import { Array as Arr } from "effect"
import type { Html } from "effect/ui/html"

import { date, rights } from "../../platform/application/access.define.ts"
import { accountPage, accountPanel } from "../../platform/application/layout.view.ts"
import { Routes } from "../../platform/routing/routes.define.ts"
import { ConnectedApps, controls, Message, type Model } from "./apps.define.ts"

type H = Html.H<typeof Message.Type>

type App = typeof Connection.Type

type State = typeof Model.Type

const activity = ({ lastUsedAt, renewedAt }: App) => {
  if (renewedAt === null) {
    return "Wacht op de app"
  }

  if (lastUsedAt === null) {
    return "Nog niet gebruikt"
  }

  return "Laatst gebruikt op " + date(lastUsedAt)
}

const revoke = (h: H, { busy, confirming, error }: State, { id, name }: App) => {
  if (confirming !== id) {
    return Button(h, {
      accessibleLabel: "Toegang van " + name + " intrekken",
      disabled: confirming !== null,
      icon: "unlink",
      label: "Toegang intrekken",
      onPress: Message.Confirm({ id }),
      tone: "danger",
    }).ref(controls.revoke.at(id))
  }

  return VStack(h, {
    children: [
      Text(h, {
        children: name + " verliest direct toegang via deze koppeling. Opnieuw koppelen kan met je passkey.",
      }),
      error !== "" && Notice(h, { children: error, tone: "error" }),
      Button(h, {
        accessibleLabel: "Ja, toegang intrekken voor " + name,
        busy,
        label: "Ja, toegang intrekken",
        onPress: Message.Revoke(),
        tone: "danger",
      }),
      Button(h, { disabled: busy, label: "Annuleren", onPress: Message.Cancel(), tone: "quiet" }).ref(
        controls.cancel,
      ),
    ],
  })
}

const entry = (h: H, model: State, app: App) =>
  accountPanel({
    children: [
      VStack(h, {
        children: [
          Heading(h, { children: app.name, level: 2 }),
          Text(h, { children: activity(app), size: "detail", tone: "muted" }),
        ],
        gap: "xs",
      }),
      VStack(h, {
        children: [
          Text(h, { children: "Toegestaan", weight: "strong" }),
          ...Arr.map(app.scopes, (scope) => Text(h, { children: rights[scope], size: "detail" })),
        ],
        gap: "xs",
      }),
      VStack(h, {
        children: [
          Text(h, {
            children: "Toestemming gegeven op " + date(app.createdAt),
            size: "detail",
            tone: "muted",
          }),
          Text(h, { children: "Geldig tot " + date(app.expiresAt), size: "detail", tone: "muted" }),
        ],
        gap: "xs",
      }),
      revoke(h, model, app),
    ],
    gap: "md",
    h,
  })

const content = (h: H, model: State) => {
  const { apps, busy, error } = model

  if (apps === null) {
    if (busy) {
      return Notice(h, { children: "Gekoppelde apps ophalen…", tone: "muted" })
    }

    return VStack(h, {
      children: [
        Notice(h, { children: error, tone: "error" }),
        Button(h, { icon: "refresh", label: "Opnieuw proberen", onPress: Message.Load() }),
      ],
    })
  }

  if (Arr.isReadonlyArrayEmpty(apps)) {
    return accountPanel({
      children: [
        Heading(h, { children: "Geen apps gekoppeld", level: 2 }),
        Text(h, {
          children:
            "Start de koppeling in de app die je wilt gebruiken. Je kiest hier welke toegang je geeft en bevestigt met je passkey.",
          tone: "muted",
        }),
      ],
      gap: "md",
      h,
    })
  }

  return VStack(h, {
    children: [
      Text(h, {
        children:
          "Apps kunnen hun toegang automatisch vernieuwen. Na 90 dagen zonder vernieuwing vervalt de koppeling.",
        tone: "muted",
      }),
      ...Arr.map(apps, (app) => entry(h, model, app)),
    ],
    gap: "lg",
  })
}

export const view = ConnectedApps.view((h, model) =>
  accountPage({
    action: Link(h, { href: Routes.Account.href(), icon: "back", label: "Je account", tone: "quiet" }),
    children: [
      model.notice !== "" &&
        Notice(h, { children: model.notice, focusTarget: controls.notice, tone: "success" }),
      content(h, model),
    ],
    h,
    title: "Gekoppelde apps",
  }),
)
