import { Button, Heading, Link, Notice, Text, VStack } from "@throwback/ui"
import { Predicate, pipe } from "effect"
import type { Html } from "effect/ui/html"

import { accountPage, accountPanel } from "../../platform/application/layout.view.ts"
import { Routes } from "../../platform/routing/routes.define.ts"
import { choose, folders, linked } from "./library.view.ts"
import { Action, Message, OneDrive, type Model, type Problem } from "./onedrive.define.ts"

type H = Html.H<typeof Message.Type>

type State = typeof Model.Type

const messages = {
  busy: "Te veel aanvragen. Wacht een minuut en probeer het opnieuw.",
  changed: "De koppeling of map is gewijzigd. Open OneDrive opnieuw.",
  consent: "Microsoft vraagt opnieuw toestemming. Kies hetzelfde Microsoft-account om je map te behouden.",
  expired: "Je sessie is verlopen.",
  missing: "Deze map is niet meer beschikbaar. Kies een andere fotomap.",
  offline: "OneDrive is even niet bereikbaar. Probeer het opnieuw.",
} satisfies Record<Exclude<typeof Problem.Type, "month">, string>

const callbackNotice = (h: H, result: string | undefined, linked: boolean) => {
  if (result === "cancelled") {
    return Notice(h, { children: "Je hebt de aanmelding bij Microsoft geannuleerd.", tone: "muted" })
  }

  if (result === "different") {
    return Notice(h, {
      children: "Dit is een andere OneDrive. Ontkoppel eerst de huidige bron als je wilt wisselen.",
      tone: "error",
    })
  }

  if (result === "failed") {
    return Notice(h, {
      children: "De koppeling is niet gelukt. Probeer het opnieuw vanuit deze browser.",
      tone: "error",
    })
  }

  if (!linked && result === "disconnected") {
    return Notice(h, { children: "OneDrive is losgekoppeld.", tone: "success" })
  }

  if (linked && result === "linked") {
    return Notice(h, { children: "OneDrive is gekoppeld.", tone: "success" })
  }

  if (linked && result === "selected") {
    return Notice(h, { children: "Je nieuwe fotomap is opgeslagen.", tone: "success" })
  }

  return null
}

const failure = (h: H, model: State, browsing: boolean) => {
  const { action, busy, problem } = model

  if (problem === null || problem === "month") {
    return null
  }

  let control

  switch (problem) {
    case "consent":
      control = Button(h, {
        disabled: busy,
        label: "Opnieuw koppelen",
        onPress: Message.Run({ action: Action.Connect() }),
        tone: "primary",
      })

      break
    case "changed":
      if (browsing) {
        control = Link(h, { disabled: busy, href: Routes.OneDrive.href(), label: "Koppeling controleren" })

        break
      }

      control = Button(h, {
        disabled: busy,
        icon: "refresh",
        label: "Koppeling controleren",
        onPress: Message.Run({ action: Action.Status() }),
      })

      break
    case "missing":
      control = pipe(h, choose(busy))

      break
    case "offline":
    case "busy":
      control = Button(h, {
        disabled: busy,
        icon: "refresh",
        label: "Opnieuw proberen",
        onPress: Message.Run({ action }),
      })

      break
  }

  return VStack(h, { children: [Notice(h, { children: messages[problem], tone: "error" }), control] })
}

const confirmation = (h: H, model: State) =>
  accountPanel({
    children: [
      Heading(h, { children: "OneDrive loskoppelen?", level: 2 }),
      Text(h, {
        children:
          "Throwback verwijdert de toegang en je mapkeuze. Je foto’s blijven in OneDrive. Throwback bewaart fotogegevens, correcties en groepen voor als je opnieuw koppelt.",
        tone: "muted",
      }),
      Text(h, {
        children: "Je kunt ook de toestemming bij Microsoft intrekken.",
        size: "detail",
        tone: "muted",
      }),
      Link(h, {
        disabled: model.busy,
        href: "https://account.live.com/consent/Manage",
        label: "Machtigingen bij Microsoft",
      }),
      Button(h, {
        busy: model.busy && model.action._tag === "Disconnect",
        disabled: model.busy,
        icon: "unlink",
        label: "Ja, OneDrive loskoppelen",
        onPress: Message.Run({ action: Action.Disconnect() }),
        tone: "danger",
      }),
      Link(h, { disabled: model.busy, href: Routes.OneDrive.href(), label: "Annuleren", tone: "quiet" }),
    ],
    h,
  })

const connect = (h: H, busy: boolean) =>
  accountPanel({
    children: [
      Heading(h, { children: "Kies je foto’s uit OneDrive", level: 2 }),
      Text(h, {
        children:
          "Koppel een persoonlijk Microsoft-account. We beginnen in je camera-album. Je kunt daarna een andere fotomap kiezen.",
      }),
      Text(h, {
        children:
          "Microsoft geeft leestoegang tot al je bestanden. Throwback bewaart die toegang versleuteld en toont alleen foto’s uit de gekozen map. Je bestanden blijven ongewijzigd.",
        size: "detail",
        tone: "muted",
      }),
      Button(h, {
        busy,
        icon: "cloud",
        label: "OneDrive koppelen",
        onPress: Message.Run({ action: Action.Connect() }),
        tone: "primary",
      }),
    ],
    h,
  })

export const view = OneDrive.view((h, model) => {
  const { route } = h.props
  const { action, busy, connection } = model
  const reconnecting = action._tag === "Connect" && connection?._tag !== "Disconnected"
  const browsing = route._tag === "OneDriveFolders"
  const problem = failure(h, model, browsing)

  const hasPage =
    (action._tag === "Preview" && model.preview !== null) ||
    (action._tag === "Browse" && model.folders !== null)

  const pageError = hasPage && problem

  let title = "OneDrive"
  let back
  let content
  let notice

  if (browsing || (route._tag === "OneDriveDisconnect" && connection?._tag === "Linked")) {
    back = Link(h, { href: Routes.OneDrive.href(), icon: "back", label: "OneDrive", tone: "quiet" })

    if (browsing) {
      title = "Fotomap kiezen"

      content = folders({ h, model, pageError })
    } else {
      title = "Koppeling beheren"

      content = confirmation(h, model)
    }
  } else {
    back = Link(h, { href: Routes.Account.href(), icon: "back", label: "Je account", tone: "quiet" })

    if (route._tag === "OneDrive" && connection !== null) {
      notice = callbackNotice(h, route.search.result, connection._tag === "Linked")
    }

    if (connection?._tag === "Disabled") {
      content = Text(h, { children: "OneDrive is op deze installatie nog niet ingesteld.", tone: "muted" })
    } else if (connection?._tag === "Linked") {
      content = linked({ folder: connection.folder, h, model, pageError })
    } else if (connection?._tag === "Disconnected") {
      content = connect(h, busy)
    }
  }

  return accountPage({
    action: back,
    children: [
      notice,
      busy &&
        (Predicate.isNullish(content) || action._tag === "Status" || reconnecting) &&
        Notice(h, { children: "Even geduld…", tone: "muted" }),
      !hasPage && problem,
      content,
    ],
    h,
    title,
  })
})
