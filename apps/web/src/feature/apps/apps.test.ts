import { it } from "@effect/vitest"
import { Effect, String as Str } from "effect"
import { HtmlCommand } from "effect/ui/html"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Locator } from "effect/ui/testing"

import { RequestApps } from "./apps.command.ts"
import { AppsPage } from "./apps.component.ts"
import { Action, controls, Outcome } from "./apps.define.ts"

const app = {
  createdAt: 1_790_000_000,
  expiresAt: 1_797_776_000,
  id: Str.repeat("a", 32),
  lastUsedAt: null,
  name: "Executor",
  renewedAt: 1_790_000_000,
  scopes: ["library:read", "previews:read"],
} as const

const pending = { ...app, id: Str.repeat("b", 32), name: "Editor", renewedAt: null }
const button = (name: string) => HtmlLocator.role("button", { name })
const ask = button("Toegang van Executor intrekken")
const confirm = button("Ja, toegang intrekken voor Executor")
const cancel = button("Annuleren")

it.effect("displays the approved rights and asks before revoking just one app", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AppsPage, {})

    scene
      .expectExact(RequestApps.make({ action: Action.List() }))
      .resolve(RequestApps, Outcome.Loaded({ apps: [app, pending] }))
      .expect(Locator.text("Nog niet gebruikt"))
      .toExist()
      .expect(Locator.text("Wacht op de app"))
      .toExist()
      .expect(Locator.text("Groepen beheren"))
      .toBeAbsent()
      .expect(confirm)
      .toBeAbsent()
      .click(ask)
      .expectExact(HtmlCommand.Focus.make({ ref: controls.cancel }))
      .resolve(HtmlCommand.Focus, { found: true })
      .expect(button("Toegang van Editor intrekken"))
      .toHaveAttribute("disabled")
      .click(cancel)
      .expectExact(HtmlCommand.Focus)
      .resolve(HtmlCommand.Focus, { found: true })
      .expect(confirm)
      .toBeAbsent()
      .click(ask)
      .expectExact(HtmlCommand.Focus.make({ ref: controls.cancel }))
      .resolve(HtmlCommand.Focus, { found: true })
      .click(confirm)
      .expectExact(RequestApps.make({ action: Action.Revoke({ id: app.id }) }))
      .expect(cancel)
      .toHaveAttribute("disabled")
      .fail(RequestApps, "Offline")
      .expectExact(HtmlCommand.Focus.make({ ref: controls.cancel }))
      .resolve(HtmlCommand.Focus, { found: true })
      .expect(Locator.text("Offline"))
      .toExist()
      .click(confirm)
      .resolve(RequestApps, Outcome.Revoked({ id: app.id }))
      .expectExact(HtmlCommand.Focus.make({ ref: controls.notice }))
      .resolve(HtmlCommand.Focus, { found: true })
      .expect(ask)
      .toBeAbsent()
      .expect(Locator.text("Toegang ingetrokken."))
      .toExist()
      .expect(button("Toegang van Editor intrekken"))
      .toExist()
  }),
)

it.effect("can reload a failed list without claiming that all access has been revoked", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AppsPage, {})
    const empty = Locator.text("Geen apps gekoppeld")

    scene
      .fail(RequestApps, "Offline")
      .expect(empty)
      .toBeAbsent()
      .click(button("Opnieuw proberen"))
      .expectExact(RequestApps.make({ action: Action.List() }))
      .resolve(RequestApps, Outcome.Loaded({ apps: [] }))
      .expect(empty)
      .toExist()
      .expect(Locator.text("Offline"))
      .toBeAbsent()
  }),
)
