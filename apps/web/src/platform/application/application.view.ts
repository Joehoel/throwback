import { Button, Heading, Link, Notice } from "@throwback/ui"

import { AccountPage } from "../../feature/accounts/accounts.component.ts"
import { AppsPage } from "../../feature/apps/apps.component.ts"
import { Platform } from "../../feature/connection/connection.component.ts"
import { ConsentPage } from "../../feature/consent/consent.component.ts"
import { OneDrivePage } from "../../feature/onedrive/onedrive.component.ts"
import { TokensPage } from "../../feature/tokens/tokens.component.ts"
import { type Drive, type Guest, type Member, Routes } from "../routing/routes.define.ts"
import { Application, Message } from "./application.define.ts"
import { centeredPage } from "./layout.view.ts"

export const view = Application.view((h, { account, notice, route, status }) => {
  const key = Routes.printPath(route)

  const pending = () =>
    centeredPage({ children: [Notice(h, { children: "Je sessie wordt gecontroleerd…", tone: "muted" })], h })

  const guest = (page: typeof Guest.Type) => {
    if (status !== "ready" || account !== null) {
      return pending()
    }

    return AccountPage(h, { key, onEmit: Message.Saved, props: { account: null, notice, route: page } })
  }

  const member = (page: typeof Member.Type) => {
    if (status !== "ready" || account === null) {
      return pending()
    }

    return AccountPage(h, { key, onEmit: Message.Saved, props: { account, notice, route: page } })
  }

  const drive = (page: typeof Drive.Type) => {
    if (status !== "ready" || account === null) {
      return pending()
    }

    return OneDrivePage(h, { key: Routes.print(page), onEmit: Message.Saved, props: { route: page } })
  }

  if (status === "offline" && route._tag !== "Status" && route._tag !== "NotFound") {
    return centeredPage({
      children: [
        Heading(h, { children: "Throwback is even niet bereikbaar", level: 1 }),
        Notice(h, { children: "Controleer je verbinding en probeer het opnieuw.", tone: "error" }),
        Button(h, { icon: "refresh", label: "Opnieuw proberen", onPress: Message.Retry() }),
      ],
      h,
    })
  }

  return Routes.match(route, {
    Account: member,
    Apps: () => {
      if (status !== "ready" || account === null) {
        return pending()
      }

      return AppsPage(h, { key, onEmit: Message.Saved, props: {} })
    },
    ChangeName: member,
    Consent: ({ params }) => {
      if (status !== "ready" || account === null) {
        return pending()
      }

      return ConsentPage(h, { key, onEmit: Message.Saved, props: params })
    },
    Login: guest,
    NewPasskey: member,
    NotFound: () =>
      centeredPage({
        children: [
          Heading(h, { children: "Pagina niet gevonden", level: 1 }),
          Link(h, { href: Routes.Login.href(), label: "Terug naar Throwback" }),
        ],
        gap: "lg",
        h,
      }),
    OneDrive: drive,
    OneDriveDisconnect: drive,
    OneDriveFolders: drive,
    Passkey: member,
    Register: guest,
    Sessions: member,
    Status: () => Platform(h, { key }),
    Tokens: () => {
      if (status !== "ready" || account === null) {
        return pending()
      }

      return TokensPage(h, { key, onEmit: Message.Saved, props: {} })
    },
  })
})
