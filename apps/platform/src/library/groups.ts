import { Group, GroupDetails, GroupQuery, ChangeGroup, CreateGroup } from "@throwback/protocol/groups"
import { id as groupId, revision as groupRevision } from "@throwback/protocol/photo"
import { Array as Arr, Effect, Order, Schema } from "effect"
import { Base64Url } from "effect/encoding"
import { SqlClient } from "effect/sql/SqlClient"

import { hash, identifier } from "../auth/crypto.ts"
import { owner } from "../data/database.ts"
import type { AccountSession } from "../sources/session.ts"
import { decode, failure, input, databaseError, json } from "./boundary.ts"

const listGroups = input(GroupQuery)
const creation = input(CreateGroup)
const existing = input(Schema.Struct({ id: groupId, revision: groupRevision }))
const edit = input(Schema.Struct({ id: groupId, patch: ChangeGroup }))
const readId = input(groupId)

const decodeGroups = decode(Schema.Array(Group))

const parse = decode(
  Schema.Struct({
    id: Group.fields.id,
    photoIds: Schema.fromJsonString(GroupDetails.fields.photoIds),
    revision: Group.fields.revision,
    title: Group.fields.title,
    total: Schema.Natural,
  }),
)

const snapshot = Effect.fn("Library.groupSnapshot")(function* (row: unknown) {
  if (row === undefined) {
    return yield* failure("Missing")
  }

  const { total, ...record } = yield* parse(row)
  const photos = record.photoIds.length

  return { ...record, photos, unavailable: total - photos }
})

const receipt = decode(Schema.Struct({ fingerprint: Schema.String, id: Schema.NullOr(Group.fields.id) }))
const parseGroup = decode(Group)

export const groupsFor = Effect.fnUntraced(function* ({ token }: AccountSession) {
  const sql = yield* SqlClient
  const account = yield* owner(token)
  const visible = sql`SELECT 1 FROM library_photos p WHERE p.id = m.photo_id AND p.account_id = g.account_id`

  const summary = sql`g.id, g.revision, g.title,
    (SELECT count(*) FROM photo_group_members m WHERE m.group_id = g.id AND EXISTS (${visible})) AS photos`

  const details = (id: string) => sql`SELECT g.id, g.title, g.revision,
    (SELECT json_group_array(m.photo_id ORDER BY m.photo_id) FROM photo_group_members m
      WHERE m.group_id = g.id AND EXISTS (${visible})) AS photoIds,
    (SELECT count(*) FROM photo_group_members m WHERE m.group_id = g.id) AS total
    FROM photo_groups g WHERE g.account_id = (${account}) AND g.id = ${id}`

  const list = Effect.fn("Library.groups")(function* (query: typeof GroupQuery.Type) {
    const { after = "", limit = 50 } = yield* listGroups(query)

    const results = yield* sql`SELECT ${summary} FROM photo_groups g WHERE g.account_id = (${account})
        AND g.id > ${after} ORDER BY g.id LIMIT ${limit + 1}`.pipe(databaseError)

    const items = yield* decodeGroups(results)

    return { groups: Arr.take(items, limit), next: items.length > limit ? items[limit - 1].id : null }
  })

  const get = Effect.fn("Library.group")(function* (id: string) {
    const key = yield* readId(id)
    const [row] = yield* details(key).pipe(databaseError)

    return yield* snapshot(row)
  })

  const valid = (members: string) =>
    sql`NOT EXISTS (SELECT 1 FROM json_each(${members}) input WHERE NOT EXISTS (
      SELECT 1 FROM library_photos p WHERE p.id = input.value AND p.account_id = (${account})
    ))`

  const addMembers = (id: string, mutation: string, members: string) =>
    sql`INSERT INTO photo_group_members(group_id,photo_id)
      SELECT g.id, value FROM photo_groups g, json_each(${members}) WHERE g.id = ${id} AND g.mutation = ${mutation}`

  const create = Effect.fn("Library.createGroup")(function* (data: typeof CreateGroup.Type) {
    const { photoIds, requestId, title } = yield* creation(data)
    const id = yield* identifier
    const mutation = yield* identifier
    const members = yield* json(Arr.sort(photoIds, Order.String))
    const fingerprint = yield* json([title, members]).pipe(Effect.flatMap(hash), Effect.map(Base64Url.encode))

    const [, , , [row]] = yield* sql
      .batch([
        sql`INSERT INTO photo_group_requests(account_id,group_id,request_id,fingerprint)
          SELECT account_id,${id},${requestId},${fingerprint} FROM (${account}) WHERE ${valid(members)}
          ON CONFLICT(account_id,request_id) DO NOTHING`,
        sql`INSERT INTO photo_groups (id,account_id,title,mutation)
          SELECT group_id,account_id,${title},${mutation} FROM photo_group_requests WHERE group_id = ${id}`,
        addMembers(id, mutation, members),
        sql`SELECT r.fingerprint,${summary} FROM photo_group_requests r
          LEFT JOIN photo_groups g ON g.id = r.group_id AND g.account_id = r.account_id
          WHERE r.account_id = (${account}) AND r.request_id = ${requestId}`,
      ])
      .pipe(databaseError)

    if (row === undefined) {
      return yield* failure("Missing")
    }

    const saved = yield* receipt(row)

    if (saved.fingerprint !== fingerprint || saved.id === null) {
      return yield* failure("Stale")
    }

    return yield* parseGroup(row)
  })

  const change = Effect.fn("Library.changeGroup")(function* (key: string, patch: typeof ChangeGroup.Type) {
    const {
      id,
      patch: { add = [], remove = [], revision, title },
    } = yield* edit({ id: key, patch })

    const mutation = yield* identifier
    const added = yield* json(add)
    const removed = yield* json(remove)
    const touched = yield* json([...add, ...remove])

    const [write, , , [row]] = yield* sql
      .batch([
        sql`UPDATE photo_groups SET title = coalesce(${title ?? null}, title), mutation = ${mutation}, revision = revision + 1
          WHERE account_id = (${account}) AND id = ${id} AND revision = ${revision} AND ${valid(touched)}
            AND NOT EXISTS (SELECT 1 FROM json_each(${added}) i WHERE EXISTS (
              SELECT 1 FROM photo_group_members WHERE group_id = ${id} AND photo_id = i.value))
            AND NOT EXISTS (SELECT 1 FROM json_each(${removed}) i WHERE NOT EXISTS (
              SELECT 1 FROM photo_group_members WHERE group_id = ${id} AND photo_id = i.value))
            AND (SELECT count(*) FROM photo_group_members WHERE group_id = ${id})
              + ${add.length - remove.length} BETWEEN 1 AND 1000
          RETURNING 1`,
        sql`DELETE FROM photo_group_members WHERE group_id = ${id} AND photo_id IN (SELECT value FROM json_each(${removed}))
          AND EXISTS (SELECT 1 FROM photo_groups WHERE id = ${id} AND mutation = ${mutation})`,
        addMembers(id, mutation, added),
        details(id),
      ])
      .pipe(databaseError)

    const value = yield* snapshot(row)

    if (Arr.isReadonlyArrayEmpty(write)) {
      return yield* failure("Stale")
    }

    return value
  })

  const remove = Effect.fn("Library.removeGroup")(function* (key: string, expected: number) {
    const { id, revision } = yield* existing({ id: key, revision: expected })

    const [check, deleted] = yield* sql
      .batch([
        sql`SELECT revision FROM photo_groups WHERE account_id = (${account}) AND id = ${id}`,
        sql`DELETE FROM photo_groups WHERE account_id = (${account}) AND id = ${id} AND revision = ${revision}
          RETURNING 1`,
      ])
      .pipe(databaseError)

    if (Arr.isReadonlyArrayEmpty(check)) {
      return yield* failure("Missing")
    }

    if (Arr.isReadonlyArrayEmpty(deleted)) {
      return yield* failure("Stale")
    }
  })

  return { change, create, get, list, remove }
})
