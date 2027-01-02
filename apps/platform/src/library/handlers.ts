import { Effect } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"

import { api } from "../contract.ts"
import { accountSession, sessionAuthority } from "../sources/session.ts"
import { CurrentPrincipal } from "./access.ts"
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

const run = <A, R>(operation: Effect.Effect<A, LibraryError, R>) =>
  operation.pipe(
    Effect.mapError(({ reason }) => errors[reason].make({})),
    Effect.provideServiceEffect(CurrentPrincipal, Effect.map(accountSession, sessionAuthority)),
  )

export const libraryHandlers = HttpApiBuilder.group(api, "library", (routes) =>
  routes
    .handle("sources", () => run(library.sourceState))
    .handle("sync", ({ params, payload }) => run(library.sync(params.id, payload)))
    .handle("syncStatus", ({ params }) => run(library.syncStatus(params.id)))
    .handle("syncStep", ({ params, payload }) => run(library.syncStep(params.id, payload)))
    .handle("photos", ({ query }) => run(library.photos(query)))
    .handle("photo", ({ params }) => run(library.photo(params.id)))
    .handle("preview", ({ params, query }) => run(library.preview(params.id, query.revision)))
    .handle("correct", ({ params, payload }) => run(library.correct(params.id, payload)))
    .handle("groups", ({ query }) => run(library.groups(query)))
    .handle("group", ({ params }) => run(library.group(params.id)))
    .handle("createGroup", ({ payload }) => run(library.createGroup(payload)))
    .handle("changeGroup", ({ params, payload }) => run(library.changeGroup(params.id, payload)))
    .handle("deleteGroup", ({ params, query }) => run(library.deleteGroup(params.id, query.revision))),
)
