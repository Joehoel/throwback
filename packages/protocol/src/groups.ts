import { Array as Arr, HashSet, Schema } from "effect"

import { title } from "./metadata.ts"
import { id, revision } from "./photo.ts"

const members = Schema.Array(id).check(Schema.isBetweenLength(1, 1000), Schema.isUnique())

export const Group = Schema.Struct({ id, photos: Schema.Natural, revision, title }).annotate({
  identifier: "Group",
})

export const GroupDetails = Schema.Struct({
  ...Group.fields,
  photoIds: Schema.Array(id),
  unavailable: Schema.Natural,
}).annotate({ identifier: "GroupDetails" })

export const GroupQuery = Schema.Struct({
  after: Schema.optionalKey(id),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: 1 }))),
}).annotate({ identifier: "GroupQuery" })

export const CreateGroup = Schema.Struct({
  photoIds: members,
  requestId: Schema.String.check(Schema.isUUID()),
  title,
}).annotate({ identifier: "CreateGroup" })

export const ChangeGroup = Schema.Struct({
  add: Schema.optionalKey(members),
  remove: Schema.optionalKey(members),
  revision,
  title: Schema.optionalKey(title),
})
  .check(
    Schema.makeFilter(({ add, remove, title }) => {
      if (add === undefined && remove === undefined && title === undefined) {
        return false
      }

      const removed = HashSet.fromIterable(remove ?? [])

      return !Arr.some(add ?? [], (key) => HashSet.has(removed, key))
    }),
  )
  .annotate({ identifier: "ChangeGroup" })

export const Groups = Schema.Struct({ groups: Schema.Array(Group), next: Schema.NullOr(id) }).annotate({
  identifier: "Groups",
})
