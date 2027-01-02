import { CorrectPhoto } from "@throwback/protocol/correction"
import { ChangeGroup, CreateGroup, GroupQuery } from "@throwback/protocol/groups"
import { id, revision } from "@throwback/protocol/photo"
import { Effect, Schema } from "effect"

import { PhotoQuery, SyncInput } from "../protocol/library.ts"
import type { AccountSession } from "../sources/session.ts"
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

export const library = (account: AccountSession) => {
  const groups = groupsFor(account)
  const photos = photosFor(account)

  return {
    changeGroup: (id: string, patch: typeof ChangeGroup.Type) =>
      Effect.flatMap(groups, (g) => g.change(id, patch)),
    correct: (id: string, patch: typeof CorrectPhoto.Type) =>
      Effect.flatMap(photos, (p) => p.correct(id, patch)),
    createGroup: (data: typeof CreateGroup.Type) => Effect.flatMap(groups, (g) => g.create(data)),
    deleteGroup: (id: string, revision: number) => Effect.flatMap(groups, (g) => g.remove(id, revision)),
    group: (id: string) => Effect.flatMap(groups, (g) => g.get(id)),
    groups: (query: typeof GroupQuery.Type = {}) => Effect.flatMap(groups, (g) => g.list(query)),
    photo: (id: string) => Effect.flatMap(photos, (p) => p.get(id)),
    photos: (query: typeof PhotoQuery.Type = {}) => Effect.flatMap(photos, (p) => p.list(query)),
    preview: (id: string, revision: number) =>
      Effect.flatMap(existing({ id, revision }), (value) => preview(account, value.id, value.revision)),
    sources: sources(account),
    sync: (id: string, options: typeof SyncInput.Type) =>
      Effect.flatMap(step({ id, options }), (request) => startSync(account, request.id, request.options)),
    syncStatus: (id: string) => Effect.flatMap(readId(id), (key) => syncStatus(account, key)),
    syncStep: (id: string, options: typeof SyncInput.Type) =>
      Effect.flatMap(step({ id, options }), (request) => syncStep(account, request.id, request.options)),
  }
}
