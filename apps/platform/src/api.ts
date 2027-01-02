import { Context, Effect, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { SqlClient } from "effect/sql/SqlClient"

import { accountHandlers } from "./account/handlers.ts"
import { tokenHandlers } from "./account/tokens.ts"
import { registrationHandlers } from "./auth/registration.ts"
import { sessionHandlers } from "./auth/session.ts"
import { api, Health } from "./contract.ts"
import { decodeRow, databaseError } from "./data/database.ts"
import { publicRoutes } from "./http/handlers.ts"
import type { TokenLimit } from "./http/security.ts"
import { libraryHandlers } from "./library/handlers.ts"
import type { StartSync } from "./library/runs.ts"
import { oauthHandlers } from "./oauth/authorize.ts"
import { driveHandlers } from "./onedrive/handlers.ts"
import type { providers } from "./providers.ts"

const decodeHealth = decodeRow(Health)

const health = Effect.fn("Platform.health")(function* () {
  const sql = yield* SqlClient
  const [row] = yield* sql`SELECT unixepoch() AS checkedAt`.pipe(databaseError)

  return yield* decodeHealth(row)
})

const handlers = HttpApiBuilder.group(api, "system", (routes) => routes.handle("health", health))

type Services = TokenLimit | SqlClient | StartSync | Layer.Success<ReturnType<typeof providers>>

class RequestServices extends Context.Service<RequestServices, Layer.Layer<Services>>()(
  "@throwback/platform/api/RequestServices",
) {}

const supply = HttpRouter.middleware<{ provides: Services }>()(
  (operation) =>
    Effect.gen(function* () {
      const layer = yield* RequestServices
      const context = yield* Layer.build(layer)

      return yield* Effect.provideContext(operation, context)
    }),
  { global: true },
)

const routes = HttpApiBuilder.layer(api).pipe(
  Layer.provide([
    handlers,
    registrationHandlers,
    sessionHandlers,
    accountHandlers,
    tokenHandlers,
    oauthHandlers,
    driveHandlers,
    libraryHandlers,
  ]),
  Layer.provide(HttpServer.layerServices),
  Layer.provide(supply),
)

const external = HttpRouter.toWebHandler(
  publicRoutes.pipe(Layer.provide(HttpServer.layerServices), Layer.provide(supply)),
  { disableLogger: true },
)

const server = HttpRouter.toWebHandler(routes, {
  disableLogger: true,
  routerConfig: { maxParamLength: 1364 },
})

const bind = (target: typeof server) => (layer: Layer.Layer<Services>) => {
  const context = RequestServices.context(layer)

  return (request: Request) => Effect.promise(() => target.handler(request, context))
}

export const handler = bind(server)
export const publicHandler = bind(external)
