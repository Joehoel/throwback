import { Schema } from "effect"

import { GroupQuery } from "./groups.ts"
import { Day } from "./metadata.ts"
import { id, Photo } from "./photo.ts"

export const Source = Schema.Struct({
  checkpoint: Schema.NullOr(id),
  folder: Schema.NullOr(Schema.String),
  id,
  lastSync: Schema.NullOr(Schema.Struct({ completedAt: Schema.Int, photos: Schema.Natural })),
  provider: Schema.String,
  syncing: Schema.Boolean,
})

export { SyncInput, SyncRun, SyncStep } from "./sync.ts"

const cursor = Schema.String.check(Schema.isBetweenLength(1, 128), Schema.isPattern(/^[A-Za-z0-9_-]+$/))

export const PhotoQuery = Schema.Struct({
  after: Schema.optionalKey(cursor),
  before: Schema.optionalKey(Day),
  from: Schema.optionalKey(Day),
  groupId: Schema.optionalKey(id),
  limit: GroupQuery.fields.limit,
  missing: Schema.optionalKey(Schema.Literals(["title", "orientation", "location", "date"])),
  needsReview: Schema.optionalKey(Schema.Boolean),
  sourceId: Schema.optionalKey(id),
}).check(Schema.makeFilter(({ before, from }) => from === undefined || before === undefined || from < before))

export const Photos = Schema.Struct({ next: Schema.NullOr(cursor), photos: Schema.Array(Photo) })
