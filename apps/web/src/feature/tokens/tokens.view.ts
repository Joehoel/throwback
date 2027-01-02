import { type PersonalToken, Scope, TokenRequest } from "@throwback/platform/tokens"
import { Button, Choice, Form, Heading, HStack, Link, Notice, Text, TextField, VStack } from "@throwback/ui"
import { Array as Arr, DateTime, Redacted, flow } from "effect"
import type { Html } from "effect/ui/html"

import { accountPage, accountPanel, accountRow } from "../../platform/application/layout.view.ts"
import { Routes } from "../../platform/routing/routes.define.ts"
import { Message, type Model, Tokens } from "./tokens.define.ts"

type H = Html.H<typeof Message.Type>

type State = typeof Model.Type

const rights = {
  "groups:write": "Groepen beheren",
  "library:read": "Bronnen, fotogegevens en groepen lezen",
  "metadata:write": "Fotogegevens corrigeren",
  "previews:read": "Fotovoorbeelden bekijken",
  "sync:write": "Synchronisatie starten",
} satisfies Record<Scope, string>

const date = flow(
  DateTime.fromEpochSeconds,
  DateTime.formatIntl(new Intl.DateTimeFormat("nl-NL", { dateStyle: "medium", timeStyle: "short" })),
)

const settings = (h: H, { busy, days, name, scopes }: State) =>
  accountPanel({
    children: [
      Heading(h, { children: "Nieuw token", level: 2 }),
      Form(h, {
        children: [
          TextField(h, {
            disabled: busy,
            label: "Naam van het token",
            maxLength: 64,
            name: "tokenName",
            onUpdate: (name) => Message.Name({ name }),
            value: name,
          }),
          Text(h, { children: "Geldig voor", weight: "strong" }),
          HStack(h, {
            children: Arr.map(TokenRequest.fields.days.literals, (value) =>
              Choice(h, {
                checked: days === value,
                disabled: busy,
                label: value + " dagen",
                name: "days",
                onChange: Message.Days({ days: value }),
                type: "radio",
                value: String(value),
              }),
            ),
            wrap: true,
          }),
          VStack(h, {
            children: [
              Text(h, { children: "Toegang tot je bibliotheek", weight: "strong" }),
              ...Arr.map(Scope.literals, (scope) =>
                Choice(h, {
                  checked: Arr.contains(scopes, scope),
                  disabled: busy || scope === "library:read",
                  label: rights[scope],
                  name: "scope",
                  onChange: Message.Toggle({ scope }),
                  type: "checkbox",
                  value: scope,
                }),
              ),
            ],
            gap: "xs",
          }),
          Button(h, {
            busy,
            icon: "fingerprint",
            label: "Bevestigen met passkey",
            submit: true,
            tone: "primary",
          }),
          Button(h, { disabled: busy, label: "Annuleren", onPress: Message.Cancel(), tone: "quiet" }),
        ],
        submit: Message.Issue(),
      }),
    ],
    h,
  })

const entry = (h: H, { busy, confirming }: State, token: typeof PersonalToken.Type) =>
  accountPanel({
    children: [
      accountRow({
        action:
          confirming === null &&
          Button(h, {
            accessibleLabel: token.name + " intrekken",
            label: "Intrekken",
            onPress: Message.Confirm({ id: token.id }),
            tone: "danger",
          }),
        content: Heading(h, { children: token.name, level: 2 }),
        h,
      }),
      Text(h, { children: "Verloopt op " + date(token.expiresAt), size: "detail", tone: "muted" }),
      ...Arr.map(token.scopes, (scope) => Text(h, { children: rights[scope], size: "detail" })),
      confirming === token.id &&
        VStack(h, {
          children: [
            Text(h, { children: "Alle apps die dit token gebruiken verliezen direct toegang." }),
            Button(h, { busy, label: "Ja, token intrekken", onPress: Message.Revoke(), tone: "danger" }),
            Button(h, { disabled: busy, label: "Annuleren", onPress: Message.Cancel(), tone: "quiet" }),
          ],
        }),
    ],
    gap: "md",
    h,
  })

const content = (h: H, model: State) => {
  const { busy, confirming, creating, secret, tokens } = model

  if (tokens === null) {
    if (busy) {
      return Notice(h, { children: "Tokens ophalen…", tone: "muted" })
    }

    return Button(h, { icon: "refresh", label: "Opnieuw proberen", onPress: Message.Load() })
  }

  if (secret !== null) {
    return accountPanel({
      children: [
        Heading(h, { children: "Bewaar je token", level: 2 }),
        Text(h, { children: "Kopieer dit token nu. Het verdwijnt zodra je dit tabblad verlaat." }),
        Text(h, { children: Redacted.value(secret), weight: "strong" }),
        Button(h, { label: "Token kopiëren", onPress: Message.Copy(), tone: "primary" }),
        Button(h, { label: "Klaar", onPress: Message.Dismiss() }),
      ],
      h,
    })
  }

  if (creating) {
    return settings(h, model)
  }

  return VStack(h, {
    children: [
      Text(h, {
        children:
          "Geef een app of AI-agent toegang tot je bibliotheek. Maak voor elke app een eigen token. Uitloggen of een passkey verwijderen trekt je tokens niet in.",
        tone: "muted",
      }),
      confirming === null && Button(h, { icon: "plus", label: "Nieuw token", onPress: Message.New() }),
      ...Arr.map(tokens, (token) => entry(h, model, token)),
    ],
    gap: "lg",
  })
}

export const view = Tokens.view((h, model) =>
  accountPage({
    action: Link(h, { href: Routes.Account.href(), icon: "back", label: "Je account", tone: "quiet" }),
    children: [
      model.error !== "" && Notice(h, { children: model.error, tone: "error" }),
      model.notice !== "" && Notice(h, { children: model.notice, tone: "success" }),
      content(h, model),
    ],
    h,
    title: "API-tokens",
  }),
)
