import { it } from "@effect/vitest"
import { Effect, String as Str } from "effect"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Locator } from "effect/ui/testing"

import { Routes } from "../../platform/routing/routes.define.ts"
import { RequestAccount } from "./accounts.command.ts"
import { AccountPage } from "./accounts.component.ts"

const button = (name: string) => HtmlLocator.role("button", { name })
const link = (name: string) => HtmlLocator.role("link", { name })
const guest = { account: null, notice: "" }
const key = { createdAt: 1_700_000_000, current: true, id: "first", lastUsedAt: null, name: "Laptop" }
const account = { displayName: "Ada", otherSessions: 0, passkeys: [key] }

it.effect("lets a user retry after cancelling sign-in", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AccountPage, { ...guest, route: Routes.Login() })
    const login = button("Inloggen met passkey")

    scene
      .expect(link("Ik heb een uitnodiging"))
      .toHaveAttribute("href", "/register")
      .click(login)
      .expect(login)
      .toHaveAttribute("disabled")
      .expect(login)
      .toHaveAttribute("aria-busy", "true")
      .expect(link("Ik heb een uitnodiging"))
      .toHaveAttribute("aria-disabled", "true")
      .expect(link("Ik heb een uitnodiging"))
      .toHaveAttribute("href", false)
      .fail(RequestAccount, "Geannuleerd")
      .expect(login)
      .toHaveAttribute("disabled", false)
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Geannuleerd")
  }),
)

it.effect("validates the invitation, hides its value and allows correcting it", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AccountPage, { ...guest, route: Routes.Register() })
    const code = HtmlLocator.label("Uitnodigingscode")
    const name = HtmlLocator.label("Je naam")

    scene
      .expect(link("Terug naar inloggen"))
      .toHaveAttribute("href", "/")
      .expect(code)
      .toHaveAttribute("type", "password")
      .type(name, "  ")
      .type(code, "kort")
      .submit(Locator.tag("form"))
      .expect(name)
      .toHaveAttribute("aria-describedby", "displayName-error")
      .expect(code)
      .toHaveAttribute("aria-invalid", false)
      .type(code, "ander")
      .expect(name)
      .toHaveAttribute("aria-invalid", "true")
      .type(name, "Ada")
      .expect(name)
      .toHaveAttribute("aria-invalid", false)
      .submit(Locator.tag("form"))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/32 tekens/)
      .expect(code)
      .toHaveAttribute("aria-invalid", "true")
      .expect(code)
      .toHaveAttribute("aria-describedby", "invitation-error")
      .expect(HtmlLocator.role("alert"))
      .toHaveAttribute("id", "invitation-error")
      .type(name, "Ada Marie")
      .expect(code)
      .toHaveAttribute("aria-invalid", "true")
      .type(code, Str.repeat("a", 32))
      .expect(code)
      .toHaveAttribute("aria-invalid", false)
      .expect(code)
      .toHaveAttribute("aria-describedby", false)
      .submit(Locator.tag("form"))
      .expect(code)
      .toHaveAttribute("disabled")
      .fail(RequestAccount, "Verlopen")
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Verlopen")
      .expect(name)
      .toHaveValue("Ada Marie")
  }),
)

it.effect("only marks the submitted action busy and keeps other actions unavailable until it settles", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AccountPage, { account, notice: "", route: Routes.ChangeName() })
    const save = button("Opslaan")
    const logout = button("Uitloggen")

    scene
      .type(HtmlLocator.label("Weergavenaam"), "Robin")
      .submit(Locator.tag("form"))
      .expect(save)
      .toHaveAttribute("aria-busy", "true")
      .expect(logout)
      .toHaveAttribute("disabled")
      .expect(logout)
      .toHaveAttribute("aria-busy", false)
      .fail(RequestAccount, "Offline")
      .expect(save)
      .toHaveAttribute("aria-busy", false)
      .expect(logout)
      .toHaveAttribute("disabled", false)
      .expect(HtmlLocator.label("Weergavenaam"))
      .toHaveValue("Robin")
      .click(logout)
      .expect(logout)
      .toHaveAttribute("aria-busy", "true")
      .expect(save)
      .toHaveAttribute("aria-busy", false)
      .expect(save)
      .toHaveAttribute("disabled")
      .fail(RequestAccount, "Offline")
  }),
)

it.effect("links to settings with a real URL and hides session revocation when alone", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AccountPage, { account, notice: "", route: Routes.Account() })

    scene
      .expect(link("Andere sessies beëindigen"))
      .toBeAbsent()
      .expect(link("Laptop beheren"))
      .toHaveAttribute("href", "/account/passkeys/first/edit")
      .expect(link("Wijzigen"))
      .toHaveAttribute("href", "/account/name")
      .expect(link("Passkey toevoegen"))
      .toHaveAttribute("href", "/account/passkeys/new")
  }),
)

it.effect("protects the last passkey and displays its stored name on a direct visit", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AccountPage, {
      account,
      notice: "",
      route: Routes.Passkey({ params: { id: key.id } }),
    })

    scene
      .expect(button("Passkey verwijderen"))
      .toBeAbsent()
      .expect(HtmlLocator.label("Naam van de passkey"))
      .toHaveValue("Laptop")
      .expect(link("Annuleren"))
      .toHaveAttribute("href", "/account")
  }),
)

it.effect("requires confirmation for passkey removal and offers a way back", () =>
  Effect.gen(function* () {
    const additional = { ...key, current: false, id: "second", name: "USB" }

    const scene = yield* HtmlScene.make(AccountPage, {
      account: { ...account, otherSessions: 1, passkeys: [key, additional] },
      notice: "",
      route: Routes.Passkey({ params: { id: "second" } }),
    })

    scene
      .expect(button("Ja, passkey verwijderen"))
      .toBeAbsent()
      .click(button("Passkey verwijderen"))
      .expect(button("Ja, passkey verwijderen"))
      .toExist()
      .expect(link("Annuleren"))
      .toHaveAttribute("href", "/account")
  }),
)
