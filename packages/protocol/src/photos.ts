import { Schema } from "effect"

import { Day } from "./metadata.ts"
import { limit } from "./pagination.ts"
import { id, Photo } from "./photo.ts"

const cursor = Schema.String.check(Schema.isBetweenLength(1, 128), Schema.isPattern(/^[A-Za-z0-9_-]+$/u))

export const PhotoQuery = Schema.Struct({
  after: Schema.optionalKey(cursor),
  before: Schema.optionalKey(Day),
  from: Schema.optionalKey(Day),
  groupId: Schema.optionalKey(id),
  limit: Schema.optionalKey(limit),
  missing: Schema.optionalKey(Schema.Literals(["title", "orientation", "location", "date"])),
  needsReview: Schema.optionalKey(Schema.Boolean),
  sourceId: Schema.optionalKey(id),
})
  .check(Schema.makeFilter(({ before, from }) => from === undefined || before === undefined || from < before))
  .annotate({ identifier: "PhotoQuery" })

export const Photos = Schema.Struct({ next: Schema.NullOr(cursor), photos: Schema.Array(Photo) }).annotate({
  identifier: "Photos",
})
