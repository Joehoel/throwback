import { it, layer } from "@effect/vitest"
import { Effect, Layer, Deferred, Redacted, String as Str } from "effect"
import { HtmlLocator, HtmlScene, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"

import { RequestTokens } from "./tokens.command.ts"
import { TokensPage } from "./tokens.component.ts"
import { Action, Outcome } from "./tokens.define.ts"

const button = (name: string) => HtmlLocator.role("button", { name })

const token = {
  createdAt: 1_700_000_000,
  expiresAt: 1_700_604_800,
  id: Str.repeat("a", 32),
  name: "Laptop",
  scopes: ["library:read", "previews:read"],
} as const

const secret = "tb_" + Str.repeat("t", 43)

it.effect("only grants selected rights and keeps the secret on the issuance screen", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TokensPage, {})
    const base = HtmlLocator.label("Bronnen, fotogegevens en groepen lezen")
    const preview = HtmlLocator.label("Fotovoorbeelden bekijken")

    scene
      .resolve(RequestTokens, Outcome.Loaded({ tokens: [] }))
      .click(button("Nieuw token"))
      .expect(base)
      .toBeChecked()
      .expect(base)
      .toHaveAttribute("disabled")
      .expect(preview)
      .toBeChecked(false)
      .type(HtmlLocator.label("Naam van het token"), token.name)
      .change(preview, { checked: true })
      .change(HtmlLocator.label("7 dagen"), { checked: true })
      .submit(Locator.tag("form"))
      .expectExact(
        RequestTokens.make({
          action: Action.Issue({ request: { days: 7, name: token.name, scopes: token.scopes } }),
        }),
      )
      .resolve(RequestTokens, Outcome.Issued({ secret: Redacted.make(secret), token }))
      .expect(Locator.text(secret))
      .toExist()
      .visibility(true)
      .visibility(false)
      .expect(Locator.text(secret))
      .toBeAbsent()
      .expect(button("Laptop intrekken"))
      .toExist()
  }),
)

it.effect("asks for confirmation before revoking and removes the revoked token", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TokensPage, {})

    scene
      .resolve(RequestTokens, Outcome.Loaded({ tokens: [token] }))
      .click(button("Laptop intrekken"))
      .click(button("Annuleren"))
      .click(button("Laptop intrekken"))
      .click(button("Ja, token intrekken"))
      .resolve(RequestTokens, Outcome.Revoked({ id: token.id }))
      .expect(button("Laptop intrekken"))
      .toBeAbsent()
      .expect(Locator.text("Het token is ingetrokken."))
      .toExist()
  }),
)

layer(TestHost.layer())((it) => {
  it.effect("keeps a token issued in the background until the user can see and leave it", () =>
    Effect.gen(function* () {
      const issued = yield* Deferred.make<typeof Outcome.Type>()

      const service = yield* Layer.build(
        RequestTokens.toLayer(({ action }) => {
          if (action._tag === "List") {
            return Effect.succeed(Outcome.Loaded({ tokens: [] }))
          }

          return Deferred.await(issued)
        }),
      )

      const play = yield* HtmlPlay.make(TokensPage, {}).pipe(Effect.provideContext(service))

      yield* play.click(button("Nieuw token"))

      yield* play.type(HtmlLocator.label("Naam van het token"), token.name)

      yield* play.submit(Locator.tag("form"))

      yield* TestHost.setVisible(false)

      yield* TestHost.settle

      yield* Deferred.succeed(issued, Outcome.Issued({ secret: Redacted.make(secret), token }))

      yield* TestHost.settle

      yield* TestHost.setVisible(true)

      yield* TestHost.settle

      yield* play.expect(Locator.text(secret)).toExist()

      yield* TestHost.setVisible(false)

      yield* TestHost.settle

      yield* TestHost.setVisible(true)

      yield* TestHost.settle

      yield* play.expect(Locator.text(secret)).toBeAbsent()
    }),
  )
})
