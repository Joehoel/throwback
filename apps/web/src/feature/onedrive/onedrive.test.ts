import { it } from "@effect/vitest"
import { Effect, String as Str } from "effect"
import { Router } from "effect/ui"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Locator } from "effect/ui/testing"

import { Routes } from "../../platform/routing/routes.define.ts"
import { RequestDrive } from "./onedrive.command.ts"
import { OneDrivePage } from "./onedrive.component.ts"
import { Action, Outcome } from "./onedrive.define.ts"

const button = (name: string) => HtmlLocator.role("button", { name })
const link = (name: string) => HtmlLocator.role("link", { name })
const request = (action: typeof Action.Type) => RequestDrive.make({ action })
const folder = { id: "August-2024", name: "Mijn reis" }
const connected = Outcome.Connection({ connection: { _tag: "Linked", folder } })
const disconnected = Outcome.Connection({ connection: { _tag: "Disconnected" } })

it.effect("does not offer to link when the installation has no Microsoft credentials", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(OneDrivePage, { route: Routes.OneDrive() })

    scene
      .expectExact(request(Action.Status()))
      .resolve(RequestDrive, Outcome.Connection({ connection: { _tag: "Disabled" } }))
      .expect(button("OneDrive koppelen"))
      .toBeAbsent()
      .expectNone()
  }),
)

it.effect("explains cancelled consent and only leaves for Microsoft after pressing connect", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(OneDrivePage, {
      route: Routes.OneDrive({ search: { result: "cancelled" } }),
    })

    const connect = button("OneDrive koppelen")
    const url = "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?state=example"

    scene
      .resolve(RequestDrive, disconnected)
      .expect(Locator.text("Je hebt de aanmelding bij Microsoft geannuleerd."))
      .toExist()
      .expectNone()
      .click(connect)
      .expect(connect)
      .toHaveAttribute("disabled")
      .expectExact(request(Action.Connect()))
      .resolve(RequestDrive, Outcome.Redirect({ url }))
      .expectExact(Router.Load.make({ href: url }))
      .resolve(Router.Load, "navigated")
  }),
)

it.effect("browses from the camera shortcut without allowing the entire drive to be selected", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(OneDrivePage, { route: Routes.OneDriveFolders() })

    scene
      .expectExact(request(Action.Browse({ cursor: null, id: null })))
      .resolve(
        RequestDrive,
        Outcome.Folders({
          folders: { camera: folder, current: null, folders: [folder], next: null, parent: null },
        }),
      )
      .expect(link("Mijn reis openen"))
      .toHaveAttribute("href", "/account/onedrive/folders?id=August-2024")
      .expect(link("Mijn reis openen"))
      .toHaveText("Mijn reis")
      .expect(button("Deze map gebruiken"))
      .toBeAbsent()
  }),
)

it.effect("only changes the selected folder after confirmation and returns to the preview", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(OneDrivePage, {
      route: Routes.OneDriveFolders({ search: { id: folder.id } }),
    })

    scene
      .expectExact(request(Action.Browse({ cursor: null, id: folder.id })))
      .resolve(
        RequestDrive,
        Outcome.Folders({
          folders: { camera: null, current: folder, folders: [], next: null, parent: "pictures" },
        }),
      )
      .expect(link("Bovenliggende map"))
      .toHaveAttribute("href", "/account/onedrive/folders?id=pictures")
      .click(button("Deze map gebruiken"))
      .expectExact(request(Action.Select({ id: folder.id })))
      .resolve(RequestDrive, Outcome.Saved({ result: "selected" }))
      .expectExact(Router.replace(Routes, Routes.OneDrive({ search: { result: "selected" } })))
      .resolve(Router.Replace, "navigated")
  }),
)

it.effect("retries folder paging in place and retains paging controls if selecting the folder fails", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(OneDrivePage, {
      route: Routes.OneDriveFolders({ search: { id: folder.id } }),
    })

    const next = Str.repeat("c", 90)
    const folders = { camera: null, current: folder, folders: [], next, parent: null }

    scene
      .resolve(RequestDrive, Outcome.Folders({ folders }))
      .expect(link("Bovenliggende map"))
      .toHaveAttribute("href", "/account/onedrive/folders")
      .click(button("Volgende"))
      .fail(RequestDrive, "offline")
      .expect(button("Volgende"))
      .toBeAbsent()
      .click(button("Opnieuw proberen"))
      .expectExact(request(Action.Browse({ cursor: next, id: folder.id })))
      .resolve(RequestDrive, Outcome.Folders({ folders: { ...folders, next: null } }))
      .click(button("Deze map gebruiken"))
      .fail(RequestDrive, "offline")
      .expect(button("Vorige"))
      .toHaveAttribute("disabled", false)
      .click(button("Opnieuw proberen"))
      .expectExact(request(Action.Select({ id: folder.id })))
      .fail(RequestDrive, "offline")
  }),
)

it.effect("filters by month and pages forward and back without changing the saved folder", () =>
  Effect.gen(function* () {
    const month = "2024-08"
    const cursor = Str.repeat("b", 90)
    const scene = yield* HtmlScene.make(OneDrivePage, { route: Routes.OneDrive({ search: { month } }) })
    const first = Outcome.Photos({ preview: { folder, month, next: cursor, photos: [] } })
    const photo = { date: "2024-08-03", image: "data:image/jpeg;base64,YQ==", name: "Bestand.jpg" }

    scene
      .resolve(RequestDrive, connected)
      .expectExact(request(Action.Preview({ cursor: null, month })))
      .expect(link("Alle maanden"))
      .toHaveAttribute("aria-disabled", "true")
      .expect(HtmlLocator.role("status"))
      .toHaveText("Fotovoorbeelden ophalen…")
      .resolve(RequestDrive, first)
      .expect(button("Vorige"))
      .toHaveAttribute("disabled")
      .click(button("Volgende"))
      .expect(HtmlLocator.role("status"))
      .toHaveText("Laden…")
      .expect(button("Volgende"))
      .toHaveAttribute("disabled")
      .expectExact(request(Action.Preview({ cursor, month })))
      .resolve(RequestDrive, Outcome.Photos({ preview: { folder, month, next: null, photos: [photo] } }))
      .expect(HtmlLocator.role("img", { name: photo.name }))
      .toHaveAttribute("src", photo.image)
      .expect(button("Volgende"))
      .toHaveAttribute("disabled")
      .expect(HtmlLocator.role("status"))
      .toHaveText("Pagina 2")
      .click(button("Vorige"))
      .expectExact(request(Action.Preview({ cursor: null, month })))
      .expect(button("Zoeken"))
      .toHaveAttribute("aria-busy", false)
      .resolve(RequestDrive, first)
      .expect(button("Vorige"))
      .toHaveAttribute("disabled")
      .type(HtmlLocator.label("Filter op maand"), "2025-03")
      .submit(Locator.tag("form"))
      .expectExact(Router.push(Routes, Routes.OneDrive({ search: { month: "2025-03" } })))
      .resolve(Router.Push, "navigated")
  }),
)

it.effect("offers to retry a failed page in place without losing the previous photos", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(OneDrivePage, { route: Routes.OneDrive() })
    const next = Str.repeat("c", 90)
    const photo = { date: null, image: null, name: "Kust.jpg" }

    scene
      .resolve(RequestDrive, connected)
      .resolve(RequestDrive, Outcome.Photos({ preview: { folder, month: null, next, photos: [photo] } }))
      .click(button("Volgende"))
      .fail(RequestDrive, "offline")
      .expect(HtmlLocator.role("img", { name: photo.name }))
      .toExist()
      .expect(button("Volgende"))
      .toBeAbsent()
      .click(button("Opnieuw proberen"))
      .expectExact(request(Action.Preview({ cursor: next, month: null })))
      .resolve(RequestDrive, Outcome.Photos({ preview: { folder, month: null, next: null, photos: [] } }))
      .expect(HtmlLocator.role("status"))
      .toHaveText("Pagina 2")
  }),
)

it.effect("retries a same-month search even when the previous results fit on one page", () =>
  Effect.gen(function* () {
    const month = "2024-08"
    const scene = yield* HtmlScene.make(OneDrivePage, { route: Routes.OneDrive({ search: { month } }) })
    const photos = Outcome.Photos({ preview: { folder, month, next: null, photos: [] } })

    scene
      .resolve(RequestDrive, connected)
      .resolve(RequestDrive, photos)
      .submit(Locator.tag("form"))
      .expect(button("Zoeken"))
      .toHaveAttribute("aria-busy", "true")
      .fail(RequestDrive, "busy")
      .click(button("Opnieuw proberen"))
      .expectExact(request(Action.Preview({ cursor: null, month })))
      .resolve(RequestDrive, photos)
      .expect(button("Opnieuw proberen"))
      .toBeAbsent()
  }),
)

it.effect("describes errors on the month field and clears them on correction", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(OneDrivePage, { route: Routes.OneDrive() })
    const filter = HtmlLocator.label("Filter op maand")

    scene
      .resolve(RequestDrive, connected)
      .resolve(RequestDrive, Outcome.Photos({ preview: { folder, month: null, next: null, photos: [] } }))
      .type(filter, "2024-13")
      .submit(Locator.tag("form"))
      .expect(filter)
      .toHaveAttribute("aria-invalid", "true")
      .expect(filter)
      .toHaveAttribute("aria-describedby", "month-error")
      .expect(HtmlLocator.role("alert"))
      .toHaveAttribute("id", "month-error")
      .type(filter, "2024-08")
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .expect(filter)
      .toHaveAttribute("aria-invalid", false)
      .expectNone()
  }),
)

it.effect("offers to renew a grant or disconnect after Microsoft denies access", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(OneDrivePage, { route: Routes.OneDrive() })

    scene
      .resolve(RequestDrive, connected)
      .fail(RequestDrive, "consent")
      .expect(link("OneDrive loskoppelen"))
      .toHaveAttribute("href", "/account/onedrive/disconnect")
      .click(button("Opnieuw koppelen"))
      .expectExact(request(Action.Connect()))
      .fail(RequestDrive, "offline")
      .expect(button("Opnieuw proberen"))
      .toExist()
  }),
)

it.effect("requires a separate confirmation to disconnect", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(OneDrivePage, { route: Routes.OneDriveDisconnect() })

    scene
      .resolve(RequestDrive, connected)
      .expectNone()
      .expect(link("Annuleren"))
      .toHaveAttribute("href", "/account/onedrive")
      .click(button("Ja, OneDrive loskoppelen"))
      .expectExact(request(Action.Disconnect()))
      .resolve(RequestDrive, Outcome.Saved({ result: "disconnected" }))
      .expectExact(Router.replace(Routes, Routes.OneDrive({ search: { result: "disconnected" } })))
      .resolve(Router.Replace, "navigated")
  }),
)
