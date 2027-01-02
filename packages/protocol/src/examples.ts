import { String as Str } from "effect"

import type { CorrectPhoto } from "./correction.ts"
import type { ChangeGroup, CreateGroup, Group } from "./groups.ts"
import type { Photo } from "./photo.ts"
import type { Source } from "./sources.ts"
import type { SyncRun } from "./sync.ts"

export const exampleId = Str.repeat("a", 32)
const exampleSource = Str.repeat("b", 32)
const title = "A day at the beach"

const photo = {
  capturedAt: "2024-08-15T10:00:00Z",
  captureSource: "provider",
  height: 3024,
  id: exampleId,
  metadata: { location: null, orientation: 1, title: null },
  name: "beach.jpg",
  needsReview: false,
  revision: 1,
  sourceId: exampleSource,
  width: 4032,
} satisfies typeof Photo.Type

const group = { id: Str.repeat("c", 32), photos: 1, revision: 1, title } satisfies typeof Group.Type
const details = { ...group, photoIds: [exampleId], unavailable: 0 }
const original = { ...photo, correction: null, original: photo.metadata }

const run = {
  changed: 0,
  error: null,
  id: Str.repeat("d", 32),
  pages: 0,
  received: 0,
  removed: 0,
  status: "queued",
  updatedAt: 1_723_716_000,
} satisfies typeof SyncRun.Type

const changes = { title }

export const requests = {
  "groups.change": { revision: 1, title: "Summer" } satisfies typeof ChangeGroup.Type,
  "groups.create": {
    photoIds: [exampleId],
    requestId: "13fb2470-30e2-490a-beda-6dd67d2b7cfc",
    title,
  } satisfies typeof CreateGroup.Type,
  "photos.correct": { changes, revision: 1 } satisfies typeof CorrectPhoto.Type,
}

export const examples = {
  "groups.change": { ...details, revision: 2, title: "Summer" },
  "groups.create": group,
  "groups.get": details,
  "groups.list": { groups: [group], next: null },
  "photos.correct": { ...original, correction: changes, metadata: { ...photo.metadata, title }, revision: 2 },
  "photos.get": original,
  "photos.list": { next: null, photos: [photo] },
  "photos.preview": { image: null },
  "sources.list": [
    {
      folder: "Camera",
      id: exampleSource,
      lastSync: null,
      provider: "example",
      syncing: false,
    } satisfies typeof Source.Type,
  ],
  "sources.sync": run,
  "sources.syncStatus": run,
}
