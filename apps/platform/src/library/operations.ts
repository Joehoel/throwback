import { CorrectPhoto } from "@throwback/protocol/correction"
import { ChangeGroup, CreateGroup, GroupQuery } from "@throwback/protocol/groups"
import { id, revision } from "@throwback/protocol/photo"
import { Array as Arr, Effect, Schema, Struct } from "effect"

import { PhotoQuery, SyncInput } from "../protocol/library.ts"
import { CurrentPrincipal, type Authority, authorize } from "./access.ts"
import { input } from "./boundary.ts"
import { sources } from "./catalogs.ts"
import { groupsFor } from "./groups.ts"
import { photosFor } from "./photos.ts"
import { preview } from "./preview.ts"
import { startSync, syncStatus } from "./runs.ts"
import { syncStep } from "./sync.ts"

const readId = input(id)
const existing = input(Schema.Struct({ id, revision }))
const step = input(Schema.Struct({ id, options: SyncInput }))

export const makeLibrary = <R>(principal: Effect.Effect<Authority, never, R>) => {
  const grant = authorize(principal)
  const read = grant("library:read")
  const manage = grant("groups:write")
  const internal = grant("internal")

  return {
    changeGroup: (id: string, patch: typeof ChangeGroup.Type) =>
      Effect.flatMap(groupsFor, (g) => g.change(id, patch)).pipe(manage),
    correct: (id: string, patch: typeof CorrectPhoto.Type) =>
      Effect.flatMap(photosFor, (p) => p.correct(id, patch)).pipe(grant("metadata:write")),
    createGroup: (data: typeof CreateGroup.Type) =>
      Effect.flatMap(groupsFor, (g) => g.create(data)).pipe(manage),
    deleteGroup: (id: string, revision: number) =>
      Effect.flatMap(groupsFor, (g) => g.remove(id, revision)).pipe(manage),
    group: (id: string) => Effect.flatMap(groupsFor, (g) => g.get(id)).pipe(read),
    groups: (query: typeof GroupQuery.Type = {}) =>
      Effect.flatMap(groupsFor, (g) => g.list(query)).pipe(read),
    photo: (id: string) => Effect.flatMap(photosFor, (p) => p.get(id)).pipe(read),
    photos: (query: typeof PhotoQuery.Type = {}) =>
      Effect.flatMap(photosFor, (p) => p.list(query)).pipe(read),
    preview: (id: string, revision: number) =>
      Effect.flatMap(existing({ id, revision }), (value) => preview(value.id, value.revision)).pipe(
        grant("previews:read"),
      ),
    sources: sources().pipe(read, Effect.map(Arr.map(Struct.omit(["checkpoint"])))),
    sourceState: sources().pipe(internal),
    sync: (id: string, options?: typeof SyncInput.Type) =>
      options === undefined
        ? Effect.flatMap(readId(id), (key) => startSync(key)).pipe(grant("sync:write"))
        : Effect.flatMap(step({ id, options }), (request) => startSync(request.id, request.options)).pipe(
            internal,
          ),
    syncStatus: (id: string) => Effect.flatMap(readId(id), syncStatus).pipe(read),
    syncStep: (id: string, options: typeof SyncInput.Type) =>
      Effect.flatMap(step({ id, options }), (request) => syncStep(request.id, request.options)).pipe(
        internal,
      ),
  }
}

export const library = makeLibrary(CurrentPrincipal)
