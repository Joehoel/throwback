import { it } from "@effect/vitest"
import { Effect, String as Str } from "effect"
import { Router } from "effect/ui"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Locator } from "effect/ui/testing"

import { RequestConsent } from "./consent.command.ts"
import { ConsentPage } from "./consent.component.ts"
import { Action, Outcome } from "./consent.define.ts"

const id = Str.repeat("a", 32)
const button = (name: string) => HtmlLocator.role("button", { name })
const approve = button("Toestaan met passkey")
const deny = button("Weigeren")
const preview = HtmlLocator.label("Fotovoorbeelden bekijken")
const base = HtmlLocator.label("Bronnen, fotogegevens en groepen lezen")

const request = {
  account: "Ada",
  host: "client.test",
  name: "Executor",
  scopes: ["library:read", "previews:read", "metadata:write"],
} as const

it.effect(
  "only offers requested scopes, keeps writes off by default and lets the user retry a cancelled passkey",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ConsentPage, { id })

      scene
        .expectExact(RequestConsent.make({ action: Action.Open(), id }))
        .expect(approve)
        .toBeAbsent()
        .resolve(RequestConsent, Outcome.Loaded({ request }))
        .expect(base)
        .toBeChecked()
        .expect(base)
        .toHaveAttribute("disabled")
        .expect(preview)
        .toBeChecked(false)
        .expect(HtmlLocator.label("Fotogegevens corrigeren"))
        .toBeChecked(false)
        .expect(HtmlLocator.label("Groepen beheren"))
        .toBeAbsent()
        .change(preview, { checked: true })
        .click(approve)
        .expectExact(
          RequestConsent.make({ action: Action.Approve({ scopes: ["library:read", "previews:read"] }), id }),
        )
        .expect(deny)
        .toHaveAttribute("disabled")
        .fail(RequestConsent, "Passkey geannuleerd")
        .expect(Locator.text("Passkey geannuleerd"))
        .toExist()
        .expect(preview)
        .toBeChecked()
        .click(approve)
        .resolve(RequestConsent, Outcome.Closed())
        .expect(approve)
        .toBeAbsent()
        .expect(deny)
        .toBeAbsent()
    }),
)

it.effect("returns to the registered callback after an explicit denial", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConsentPage, { id })
    const href = "https://client.test/callback?error=access_denied"

    scene
      .fail(RequestConsent, "Offline")
      .click(button("Opnieuw proberen"))
      .resolve(RequestConsent, Outcome.Loaded({ request }))
      .click(deny)
      .expectExact(RequestConsent.make({ action: Action.Deny(), id }))
      .expect(approve)
      .toHaveAttribute("disabled")
      .resolve(RequestConsent, Outcome.Redirect({ redirectTo: href }))
      .expectExact(Router.Load.make({ href }))
      .resolve(Router.Load, "navigated")
      .expect(Locator.text("Je keuze is verwerkt. Je kunt dit venster sluiten."))
      .toExist()
      .expect(approve)
      .toBeAbsent()
  }),
)
