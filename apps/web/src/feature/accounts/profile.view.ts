import type { Account } from "@throwback/platform/contract"
import { Button, Form, Heading, Link, Notice, Panel, Text, TextField, VStack } from "@throwback/ui"
import { Array as Arr, DateTime, String as Str, flow, pipe } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import {
  accountPage,
  accountPanel,
  accountRow,
  accountSummary,
} from "../../platform/application/layout.view.ts"
import { Member, Routes } from "../../platform/routing/routes.define.ts"
import { Action, Message, type Model, findPasskey } from "./accounts.define.ts"

type H = Html.H<typeof Message.Type>

type State = typeof Model.Type

type FormState = { readonly h: H; readonly model: State }

type Profile = typeof Account.Type

type Key = Profile["passkeys"][number]

const formatDate = flow(
  DateTime.fromEpochSeconds,
  DateTime.formatIntl(new Intl.DateTimeFormat("nl-NL", { dateStyle: "medium" })),
)

const keyDate = ({ createdAt, lastUsedAt }: Key) => {
  if (lastUsedAt !== null) {
    return "Gebruikt op " + formatDate(lastUsedAt)
  }

  return "Toegevoegd op " + formatDate(createdAt)
}

const passkey = (h: H, key: Key, disabled: boolean) =>
  accountRow({
    action: Link(h, {
      accessibleLabel: key.name + " beheren",
      disabled,
      href: Routes.Passkey.href({ params: { id: key.id } }),
      label: "Beheren",
    }),
    content: VStack(h, {
      children: [
        Text(h, { children: key.name, weight: "strong" }),
        key.current && Text(h, { children: "Huidige passkey", size: "detail", tone: "accent" }),
        Text(h, { children: keyDate(key), size: "detail", tone: "muted" }),
      ],
      gap: "xs",
    }),
    h,
  })

const sessionText = (count: number) => {
  if (count === 0) {
    return "Je bent alleen hier ingelogd."
  }

  if (count === 1) {
    return "Je hebt nog één andere actieve sessie."
  }

  return `Je hebt nog ${count} andere actieve sessies.`
}

const overview = (h: H, account: Profile, disabled: boolean) =>
  VStack(h, {
    children: [
      Panel(h, {
        children: [
          accountSummary({
            action: Link(h, { disabled, href: Routes.ChangeName.href(), icon: "edit", label: "Wijzigen" }),
            h,
            label: "Weergavenaam",
            title: account.displayName,
          }),
        ],
      }),
      Panel(h, {
        children: [
          accountSummary({
            action: Link(h, {
              disabled,
              href: Routes.OneDrive.href(),
              icon: "cloud",
              label: "OneDrive beheren",
            }),
            h,
            label: "Fotobronnen",
            title: "OneDrive",
          }),
        ],
      }),
      accountPanel({
        children: [
          Heading(h, { children: "Passkeys", level: 2 }),
          ...Arr.map(account.passkeys, (key) => passkey(h, key, disabled)),
          account.passkeys.length === 1 &&
            Text(h, {
              children:
                "Zonder je passkey kun je dit account niet herstellen. Voeg een tweede toe als reserve.",
              size: "detail",
              tone: "muted",
            }),
          Link(h, {
            disabled,
            href: Routes.NewPasskey.href(),
            icon: "plus",
            label: "Passkey toevoegen",
          }),
        ],
        h,
      }),
      accountPanel({
        children: [
          Heading(h, { children: "Externe toegang", level: 2 }),
          Link(h, { disabled, href: Routes.Apps.href(), label: "Gekoppelde apps" }),
          Link(h, { disabled, href: Routes.Tokens.href(), label: "API-tokens beheren" }),
        ],
        gap: "md",
        h,
      }),
      accountPanel({
        children: [
          Heading(h, { children: "Sessies", level: 2 }),
          Text(h, { children: sessionText(account.otherSessions), tone: "muted" }),
          account.otherSessions > 0 &&
            Link(h, {
              disabled,
              href: Routes.Sessions.href(),
              label: "Andere sessies beëindigen",
            }),
        ],
        gap: "md",
        h,
      }),
    ],
    gap: "lg",
  })

const removeText = (key: Key) => {
  if (key.current) {
    return "Hiermee log je ook uit op dit apparaat. Je kunt daarna weer inloggen met een van je andere passkeys."
  }

  return "Je wordt uitgelogd op alle apparaten die deze passkey gebruiken. De passkey kan nog wel in je wachtwoordmanager staan."
}

export const feedback = ({
  h,
  model,
  notice,
  tone = "muted",
}: FormState & { notice: string; tone?: "muted" | "success" }) => {
  const error = model.errors.request ?? ""

  if (Str.isNonEmpty(error)) {
    return Notice(h, { children: error, tone: "error" })
  }

  if (Str.isNonEmpty(notice)) {
    return Notice(h, { children: notice, tone })
  }

  return null
}

export const nameField = ({
  h,
  label,
  model,
  name,
}: FormState & { label: string; name: "displayName" | "passkeyName" }) =>
  TextField(h, {
    disabled: model.pending !== null,
    error: model.errors.name,
    label,
    maxLength: 64,
    name,
    onUpdate: (value) => Message.NameChanged({ value }),
    value: model.name,
  })

const run = (model: State, action: typeof Action.Type) => ({
  busy: model.pending === action._tag,
  disabled: model.pending !== null,
  onPress: Message.Run({ action }),
})

const settings = (h: H, account: Profile, model: State, route: typeof Member.Type) => {
  const { options, pending } = model
  const name = Str.trim(model.name)
  const disabled = pending !== null

  const cancel = () =>
    Link(h, {
      disabled,
      href: Routes.Account.href(),
      label: "Annuleren",
      tone: "quiet",
    })

  const save = () =>
    Button(h, {
      busy: pending === "Rename" || pending === "RenameKey",
      disabled,
      label: "Opslaan",
      submit: true,
      tone: "primary",
    })

  const confirmation = (title: string, text: string, action: View.Content<typeof Message.Type>) =>
    VStack(h, {
      children: [
        Heading(h, { children: title, level: 2 }),
        Text(h, { children: text, tone: "muted" }),
        action,
        cancel(),
      ],
      gap: "lg",
    })

  return Member.match(route, {
    Account: () => overview(h, account, disabled),
    ChangeName: () =>
      Form(h, {
        children: [
          Heading(h, { children: "Je naam wijzigen", level: 2 }),
          nameField({ h, label: "Weergavenaam", model, name: "displayName" }),
          save(),
          cancel(),
        ],
        submit: Message.Run({ action: Action.Rename({ displayName: name }) }),
      }),
    NewPasskey: () => {
      if (options !== null) {
        return confirmation(
          `‘${name}’ aanmaken`,
          "Je identiteit is bevestigd. Kies nu een ander apparaat, een andere wachtwoordmanager of een beveiligingssleutel.",
          Button(h, {
            ...run(model, Action.Enroll({ name, options })),
            icon: "plus",
            label: "Nieuwe passkey aanmaken",
            tone: "primary",
          }),
        )
      }

      return Form(h, {
        children: [
          Heading(h, { children: "Passkey toevoegen", level: 2 }),
          Text(h, {
            children:
              "Geef de nieuwe passkey een herkenbare naam. Bevestig daarna met een bestaande passkey dat jij het bent.",
            tone: "muted",
          }),
          nameField({ h, label: "Naam van de nieuwe passkey", model, name: "passkeyName" }),
          Button(h, {
            busy: pending === "Authorize",
            disabled,
            icon: "fingerprint",
            label: "Identiteit bevestigen",
            submit: true,
            tone: "primary",
          }),
          cancel(),
        ],
        submit: Message.Run({ action: Action.Authorize({ name }) }),
      })
    },
    Passkey: ({ params: { id } }) => {
      const key = pipe(account, findPasskey(id))

      if (key === undefined) {
        return VStack(h, {
          children: [
            Heading(h, { children: "Passkey niet gevonden", level: 2 }),
            Link(h, { href: Routes.Account.href(), label: "Terug naar je account" }),
          ],
        })
      }

      if (model.confirming) {
        return confirmation(
          `‘${key.name}’ verwijderen?`,
          removeText(key),
          Button(h, {
            ...run(model, Action.Remove({ id })),
            label: "Ja, passkey verwijderen",
            tone: "danger",
          }),
        )
      }

      return Form(h, {
        children: [
          Heading(h, { children: "Passkey beheren", level: 2 }),
          nameField({ h, label: "Naam van de passkey", model, name: "passkeyName" }),
          save(),
          cancel(),
          account.passkeys.length === 1 &&
            Text(h, {
              children: "Je kunt je laatste passkey niet verwijderen.",
              size: "detail",
              tone: "muted",
            }),
          account.passkeys.length > 1 &&
            Button(h, {
              disabled,
              label: "Passkey verwijderen",
              onPress: Message.ConfirmRemove(),
              tone: "danger",
            }),
        ],
        submit: Message.Run({ action: Action.RenameKey({ id, name }) }),
      })
    },
    Sessions: () =>
      confirmation(
        "Andere sessies beëindigen?",
        "Je blijft alleen in deze browser ingelogd. Je passkeys blijven werken.",
        Button(h, {
          ...run(model, Action.EndOthers()),
          label: "Ja, andere sessies beëindigen",
          tone: "danger",
        }),
      ),
  })
}

export const profile = ({
  account,
  h,
  model,
  notice,
  route,
}: FormState & { account: Profile; notice: string; route: typeof Member.Type }) => {
  let content = settings(h, account, model, route)

  if (route._tag !== "Account") {
    content = Panel(h, { children: [content] })
  }

  return accountPage({
    action: Button(h, {
      ...run(model, Action.Logout()),
      icon: "logout",
      label: "Uitloggen",
      tone: "quiet",
    }),
    children: [feedback({ h, model, notice, tone: "success" }), content],
    h,
    title: "Je account",
  })
}
