import { layer, expect } from "@effect/vitest"
import { Deferred, Effect, Layer, String as Str } from "effect"
import { Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"

import { RequestAccount, RestoreSession } from "../../feature/accounts/accounts.command.ts"
import { Outcome } from "../../feature/accounts/accounts.define.ts"
import { RequestApps } from "../../feature/apps/apps.command.ts"
import { Outcome as AppsResult } from "../../feature/apps/apps.define.ts"
import { CheckDatabase } from "../../feature/connection/connection.command.ts"
import { RequestConsent } from "../../feature/consent/consent.command.ts"
import { Outcome as ConsentResult } from "../../feature/consent/consent.define.ts"
import { RequestDrive } from "../../feature/onedrive/onedrive.command.ts"
import { Outcome as DriveResult } from "../../feature/onedrive/onedrive.define.ts"
import { RequestTokens } from "../../feature/tokens/tokens.command.ts"
import { Outcome as TokenResult } from "../../feature/tokens/tokens.define.ts"
import { Routes } from "../routing/routes.define.ts"
import { App } from "./application.component.ts"

const button = (name: string) => HtmlLocator.role("button", { name })
const key = { createdAt: 1_700_000_000, current: true, id: "first", lastUsedAt: null, name: "Laptop" }
const account = { displayName: "Ada", otherSessions: 1, passkeys: [key] }

const application = (url: string, initial: typeof account | null = null) =>
  Layer.mergeAll(
    TestHost.layer(),
    Router.memory({ restore: false, routes: Routes, url }),
    CheckDatabase.toLayer(() => Effect.succeed({ checkedAt: 1_700_000_000 })),
    RestoreSession.toLayer(() => Effect.succeed(initial)),
    RequestApps.toLayer(() => Effect.succeed(AppsResult.Loaded({ apps: [] }))),
    RequestConsent.toLayer(() =>
      Effect.succeed(
        ConsentResult.Loaded({
          request: { account: "Ada", host: "client.test", name: "Executor", scopes: ["library:read"] },
        }),
      ),
    ),
    RequestTokens.toLayer(() => Effect.succeed(TokenResult.Loaded({ tokens: [] }))),
    RequestDrive.toLayer(() =>
      Effect.succeed(DriveResult.Connection({ connection: { _tag: "Disconnected" } })),
    ),
    RequestAccount.toLayer(({ action }) => {
      if (action._tag === "Logout") {
        return Effect.succeed(Outcome.Done({ account: null, notice: "Tot ziens" }))
      }

      if (action._tag === "RenameKey") {
        return Effect.succeed(
          Outcome.Done({
            account: { ...account, passkeys: [{ ...key, name: action.name }] },
            notice: "Opgeslagen",
          }),
        )
      }

      if (action._tag === "EndOthers") {
        return Effect.succeed(
          Outcome.Done({ account: { ...account, otherSessions: 0 }, notice: "Opgeslagen" }),
        )
      }

      return Effect.succeed(Outcome.Done({ account, notice: "Welkom" }))
    }),
  )

const open = () => HtmlPlay.make(App, Router.props(Routes))

layer(application("/account"))((it) => {
  it.effect("redirects private links without adding a history entry, then signs in and out", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router
      const play = yield* open()

      expect(router.location()).toMatchObject({ index: 0, url: "/" })
      expect(play.root.head().title).toBe("Inloggen – Throwback")

      yield* play.expect(Locator.text("Ada")).toBeAbsent()

      yield* play.click(button("Inloggen met passkey"))

      expect(router.location().url).toBe("/account")
      expect(play.root.head().title).toBe("Account – Throwback")

      yield* play.expect(Locator.text("Ada")).toExist()

      yield* play.click(button("Uitloggen"))

      expect(router.location().url).toBe("/")
      expect(play.root.head().title).toBe("Inloggen – Throwback")

      yield* play.expect(Locator.text("Ada")).toBeAbsent()

      yield* play.expect(HtmlLocator.role("status")).toHaveText("Tot ziens")
    }),
  )
})

layer(application("/"))((it) => {
  it.effect("mounts fresh forms on browser back and forward", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router
      const play = yield* open()
      const code = HtmlLocator.label("Uitnodigingscode")

      yield* router.push(Routes.Register())

      yield* TestHost.settle

      yield* play.type(code, Str.repeat("a", 32))

      yield* router.back

      yield* TestHost.settle

      yield* play.expect(code).toBeAbsent()

      yield* router.forward

      yield* TestHost.settle

      yield* play.expect(code).toHaveValue("")
    }),
  )
})

layer(application("/account/passkeys/first/edit", account))((it) => {
  it.effect("restores direct links and updates the overview after saving and revoking", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router
      const play = yield* open()

      yield* play.type(HtmlLocator.label("Naam van de passkey"), "Thuis")

      yield* play.click(button("Opslaan"))

      expect(router.location().url).toBe("/account")

      yield* play.expect(HtmlLocator.role("link", { name: "Thuis beheren" })).toExist()

      yield* play.expect(HtmlLocator.role("status")).toHaveText("Opgeslagen")

      yield* router.push(Routes.Sessions())

      yield* TestHost.settle

      yield* play.click(button("Ja, andere sessies beëindigen"))

      yield* play.expect(Locator.text("Je bent alleen hier ingelogd.")).toExist()

      expect(router.location().url).toBe("/account")
    }),
  )
})

layer(application("/register", account))((it) => {
  it.effect("redirects an authenticated visitor away from registration and handles unknown links", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router
      const play = yield* open()

      expect(router.location().url).toBe("/account")

      yield* router.navigate("/account/passkeys/missing/edit")

      yield* TestHost.settle

      yield* play.expect(Locator.text("Passkey niet gevonden")).toExist()

      yield* play.expect(button("Opslaan")).toBeAbsent()

      yield* router.navigate("/account/passkeys/not.a.valid.id/edit")

      yield* TestHost.settle

      yield* play.expect(Locator.text("Pagina niet gevonden")).toExist()

      yield* router.navigate("/unknown")

      yield* TestHost.settle

      yield* play.expect(Locator.text("Pagina niet gevonden")).toExist()
    }),
  )
})

layer(application("/account/name"))((it) => {
  it.effect("returns to the requested internal page after login and clears the target on logout", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router
      const play = yield* open()

      expect(router.location().url).toBe("/")

      yield* play.click(button("Inloggen met passkey"))

      expect(router.location().url).toBe("/account/name")

      yield* play.expect(HtmlLocator.label("Weergavenaam")).toHaveValue("Ada")

      yield* play.click(button("Uitloggen"))

      yield* play.click(button("Inloggen met passkey"))

      expect(router.location().url).toBe("/account")
    }),
  )
})

layer(
  Layer.merge(
    application("/status"),
    RestoreSession.toLayer(() => Effect.fail(undefined)),
  ),
)((it) => {
  it.effect("leaves system status available when sessions are offline", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router
      const play = yield* open()

      yield* play.expect(Locator.text("Platform verbonden")).toExist()

      yield* router.push(Routes.Login())

      yield* TestHost.settle

      yield* play.expect(HtmlLocator.role("heading", { name: "Throwback is even niet bereikbaar" })).toExist()

      yield* play.expect(button("Opnieuw proberen")).toExist()

      yield* play.click(button("Opnieuw proberen"))

      yield* play.expect(HtmlLocator.role("alert")).toExist()

      yield* router.back

      yield* TestHost.settle

      yield* play.expect(Locator.text("Platform verbonden")).toExist()
    }),
  )
})

layer(application("/register"))((it) => {
  it.effect("interrupts a pending login command when Back leaves the route", () =>
    Effect.gen(function* () {
      const interrupted = yield* Deferred.make<void>()
      const pending = Effect.never.pipe(Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined)))
      const router = yield* Router.Router
      const handler = yield* Layer.build(RequestAccount.toLayer(() => pending))
      const play = yield* open().pipe(Effect.provideContext(handler))
      const login = button("Inloggen met passkey")

      yield* router.push(Routes.Login())

      yield* TestHost.settle

      yield* play.click(login)

      yield* play.expect(login).toHaveAttribute("disabled")

      const interruptedBeforeBack = yield* Deferred.isDone(interrupted)

      expect(interruptedBeforeBack).toBe(false)

      yield* router.back

      yield* TestHost.settle

      const cancelled = yield* Deferred.isDone(interrupted)

      expect(cancelled).toBe(true)

      yield* play.expect(HtmlLocator.label("Uitnodigingscode")).toHaveValue("")
    }),
  )
})

const consentUrl = "/connect/" + Str.repeat("a", 32)

layer(application(consentUrl))((it) => {
  it.effect("returns to the same consent request after login without granting access", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router
      const play = yield* open()

      expect(router.location().url).toBe("/")

      yield* play.expect(button("Toestaan met passkey")).toBeAbsent()

      yield* play.click(button("Inloggen met passkey"))

      expect(router.location().url).toBe(consentUrl)
      expect(play.root.head().title).toBe("App koppelen – Throwback")

      yield* play.expect(button("Toestaan met passkey")).toExist()

      yield* play.expect(Locator.text("Executor vraagt toegang")).toExist()
    }),
  )
})

const previewFolder = { id: "camera", name: "Camera-album" }

layer(
  Layer.merge(
    application("/account/onedrive?month=2024-08"),
    RequestDrive.toLayer(({ action }) => {
      if (action._tag === "Preview") {
        return Effect.succeed(
          DriveResult.Photos({
            preview: {
              folder: previewFolder,
              month: action.month,
              next: null,
              photos: [{ date: null, image: null, name: action.month ?? "Alles" }],
            },
          }),
        )
      }

      return Effect.succeed(DriveResult.Connection({ connection: { _tag: "Linked", folder: previewFolder } }))
    }),
  ),
)((it) => {
  it.effect("restores a protected OneDrive month after signing in and reloads results on browser back", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router

      const play = yield* open()

      expect(router.location().url).toBe("/")

      yield* play.click(button("Inloggen met passkey"))

      expect(router.location().url).toBe("/account/onedrive?month=2024-08")

      yield* play.expect(HtmlLocator.role("img", { name: "2024-08" })).toExist()

      yield* router.push(Routes.OneDrive({ search: { month: "2024-09" } }))

      yield* TestHost.settle

      yield* play.expect(HtmlLocator.role("img", { name: "2024-09" })).toExist()

      yield* play.expect(HtmlLocator.role("img", { name: "2024-08" })).toBeAbsent()

      yield* router.back

      yield* TestHost.settle

      yield* play.expect(HtmlLocator.label("Filter op maand")).toHaveValue("2024-08")
    }),
  )
})

layer(
  Layer.merge(
    application("/account/onedrive", account),
    RequestDrive.toLayer(() => Effect.fail("expired")),
  ),
)((it) => {
  it.effect("leaves a private photo page when the session has expired", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router
      const play = yield* open()

      expect(router.location().url).toBe("/")

      yield* play.expect(HtmlLocator.role("status")).toHaveText("Je sessie is verlopen. Log opnieuw in.")

      yield* play.expect(button("OneDrive koppelen")).toBeAbsent()
    }),
  )
})

layer(application("/account/apps"))((it) => {
  it.effect("restores the connected apps page only after signing in", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router
      const play = yield* open()
      const empty = HtmlLocator.role("heading", { name: "Geen apps gekoppeld" })

      yield* play.expect(empty).toBeAbsent()

      yield* play.click(button("Inloggen met passkey"))

      expect(router.location().url).toBe("/account/apps")
      expect(play.root.head().title).toBe("Gekoppelde apps – Throwback")

      yield* play.expect(empty).toExist()
    }),
  )
})

layer(application("/account/tokens"))((it) => {
  it.effect("restores the token manager only after signing in", () =>
    Effect.gen(function* () {
      const router = yield* Router.Router
      const play = yield* open()

      expect(router.location().url).toBe("/")

      yield* play.expect(button("Nieuw token")).toBeAbsent()

      yield* play.click(button("Inloggen met passkey"))

      expect(router.location().url).toBe("/account/tokens")
      expect(play.root.head().title).toBe("API-tokens – Throwback")

      yield* play.expect(button("Nieuw token")).toExist()
    }),
  )
})
