import { prefix, publicApi } from "@throwback/protocol"
import { Problem } from "@throwback/protocol/errors"
import { BearerToken } from "@throwback/protocol/security"
import { Effect, Layer } from "effect"
import { HttpEffect, HttpServerResponse } from "effect/http"
import { HttpApiBuilder, HttpApiError, HttpApiMiddleware } from "effect/http-api"

import { authenticate } from "../auth/bearer.ts"
import { CurrentPrincipal } from "../library/access.ts"
import type { LibraryError } from "../library/boundary.ts"
import { library } from "../library/operations.ts"
import { authorization, TokenLimit } from "./security.ts"

const errors = {
  AccessDenied: Problem.Forbidden,
  InvalidInput: HttpApiError.BadRequestProblem,
  Missing: Problem.Missing,
  RestartRequired: Problem.Conflict,
  Stale: Problem.Conflict,
  Unavailable: Problem.Unavailable,
}

const principal = Effect.gen(function* () {
  const credential = yield* BearerToken

  const { id, principal } = yield* authenticate(credential).pipe(
    Effect.mapError((error) =>
      error._tag === "Unauthorized" ? Problem.InvalidToken.make({}) : Problem.Unavailable.make({}),
    ),
  )

  const limit = yield* TokenLimit

  yield* limit(id)

  return principal
})

const run = <A, R>(operation: Effect.Effect<A, LibraryError, R>) =>
  operation.pipe(
    Effect.tapError(({ retryAfterSeconds }) =>
      retryAfterSeconds === undefined
        ? Effect.void
        : HttpEffect.appendPreResponseHandler((_, response) =>
            response.pipe(
              HttpServerResponse.setHeader("Retry-After", String(retryAfterSeconds)),
              Effect.succeed,
            ),
          ),
    ),
    Effect.mapError(({ reason }) => errors[reason].make({})),
    Effect.provideServiceEffect(CurrentPrincipal, principal),
  )

const sources = HttpApiBuilder.group(publicApi, "sources", (routes) =>
  routes
    .handle("list", () => run(library.sources))
    .handle("sync", ({ params }) => run(library.sync(params.id)))
    .handle("syncStatus", ({ params }) => run(library.syncStatus(params.id))),
)

const photos = HttpApiBuilder.group(publicApi, "photos", (routes) =>
  routes
    .handle("list", ({ query }) => run(library.photos(query)))
    .handle("get", ({ params }) => run(library.photo(params.id)))
    .handle("preview", ({ params, query }) => run(library.preview(params.id, query.revision)))
    .handle("correct", ({ params, payload }) => run(library.correct(params.id, payload))),
)

const groups = HttpApiBuilder.group(publicApi, "groups", (routes) =>
  routes
    .handle("list", ({ query }) => run(library.groups(query)))
    .handle("get", ({ params }) => run(library.group(params.id)))
    .handle("create", ({ payload }) => run(library.createGroup(payload)))
    .handle("change", ({ params, payload }) => run(library.changeGroup(params.id, payload)))
    .handle("remove", ({ params, query }) => run(library.deleteGroup(params.id, query.revision))),
)

export const publicRoutes = HttpApiBuilder.layer(publicApi, { openapiPath: `${prefix}/openapi.json` }).pipe(
  Layer.provide([sources, photos, groups]),
  Layer.provide([authorization, HttpApiMiddleware.layerProblemDetails()]),
)
