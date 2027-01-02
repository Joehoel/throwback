import { Effect } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"

import { api } from "../contract.ts"
import { accountSession } from "../sources/session.ts"
import type { LibraryError } from "./boundary.ts"
import { library } from "./operations.ts"

const errors = {
  AccessDenied: HttpApiError.Forbidden,
  InvalidInput: HttpApiError.BadRequest,
  Missing: HttpApiError.NotFound,
  RestartRequired: HttpApiError.Gone,
  Stale: HttpApiError.Conflict,
  Unavailable: HttpApiError.ServiceUnavailable,
}

const run = <A, E>(operation: (lib: ReturnType<typeof library>) => Effect.Effect<A, LibraryError, E>) =>
  Effect.flatMap(accountSession, (session) =>
    operation(library(session)).pipe(Effect.mapError(({ reason }) => errors[reason].make({}))),
  )

export const libraryHandlers = HttpApiBuilder.group(api, "library", (routes) =>
  routes
    .handle("sources", () => run((lib) => lib.sources))
    .handle("sync", ({ params, payload }) => run((lib) => lib.sync(params.id, payload)))
    .handle("syncStatus", ({ params }) => run((lib) => lib.syncStatus(params.id)))
    .handle("syncStep", ({ params, payload }) => run((lib) => lib.syncStep(params.id, payload)))
    .handle("photos", ({ query }) => run((lib) => lib.photos(query)))
    .handle("photo", ({ params }) => run((lib) => lib.photo(params.id)))
    .handle("preview", ({ params, query }) => run((lib) => lib.preview(params.id, query.revision)))
    .handle("correct", ({ params, payload }) => run((lib) => lib.correct(params.id, payload)))
    .handle("groups", ({ query }) => run((lib) => lib.groups(query)))
    .handle("group", ({ params }) => run((lib) => lib.group(params.id)))
    .handle("createGroup", ({ payload }) => run((lib) => lib.createGroup(payload)))
    .handle("changeGroup", ({ params, payload }) => run((lib) => lib.changeGroup(params.id, payload)))
    .handle("deleteGroup", ({ params, query }) => run((lib) => lib.deleteGroup(params.id, query.revision))),
)
