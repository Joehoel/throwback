import { it } from "@effect/vitest"
import { Effect } from "effect"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Locator } from "effect/ui/testing"

import { CheckDatabase } from "./connection.command.ts"
import { Platform } from "./connection.component.ts"

it.effect("checks on mount and allows retry after a failed connection", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(Platform, {})
    const retry = HtmlLocator.role("button", { name: "Opnieuw controleren" })
    const heading = Locator.tag("h1")

    scene
      .expect(heading)
      .toHaveText("Verbinding controleren…")
      .expect(retry)
      .toHaveAttribute("disabled")
      .fail(CheckDatabase, undefined)
      .expect(heading)
      .toHaveText("Verbinding mislukt")
      .click(retry)
      .expect(retry)
      .toHaveAttribute("disabled")
      .resolve(CheckDatabase, { checkedAt: 1_700_000_000 })
      .expect(heading)
      .toHaveText("Platform verbonden")
      .expect(retry)
      .toHaveAttribute("disabled", false)
  }),
)
