import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Router } from "effect/ui"
import { BrowserHost, BrowserRouter } from "effect/ui/html"

import { accountCommands } from "./feature/accounts/accounts.command.ts"
import { appCommands } from "./feature/apps/apps.command.ts"
import { connectionCommands } from "./feature/connection/connection.command.ts"
import { consentCommands } from "./feature/consent/consent.command.ts"
import { driveCommands } from "./feature/onedrive/onedrive.command.ts"
import { tokenCommands } from "./feature/tokens/tokens.command.ts"
import { App } from "./platform/application/application.component.ts"
import { Routes } from "./platform/routing/routes.define.ts"

const root = document.getElementById("root")

if (root !== null) {
  BrowserHost.mount(App, Router.props(Routes), root).pipe(
    Layer.provide([
      BrowserRouter.layer({ restore: false, routes: Routes }),
      accountCommands,
      appCommands,
      consentCommands,
      driveCommands,
      tokenCommands,
      connectionCommands,
    ]),
    Layer.provide(FetchHttpClient.layer),
    Layer.launch,
    Effect.runFork,
  )
}
