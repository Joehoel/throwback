import { expect } from "@effect/vitest"
import { String as Str, Array as Arr, Order, Effect } from "effect"

import { json } from "../api.fixture.ts"
import { picture } from "../onedrive/drive.fixture.ts"
import { it } from "./library.fixture.ts"

it.live(
  "creates, reads, changes and deletes a memory without ever changing the photos",
  ({ drive, library }) =>
    Effect.gen(function* () {
      const { api, photos } = library

      drive.responders.set("/items/camera/children", () =>
        Response.json({ value: [picture(1), picture(2), picture(3)] }),
      )

      yield* library.scan()

      const [first, second, third] = (yield* photos()).photos

      const input = { photoIds: [first.id, third.id], title: "Dubrovnik" }

      const group = yield* library.createGroup(input)

      const path = "/groups/" + group.id
      const filter = "?groupId=" + group.id

      expect(group).toEqual({ id: expect.any(String), photos: 2, revision: 1, title: "Dubrovnik" })

      const createdGroups = yield* api("/groups").pipe(Effect.flatMap(json))

      expect(createdGroups).toEqual({ groups: [group], next: null })

      expect((yield* photos(filter)).photos).toEqual([first, third])

      const details = yield* library.group(group.id)

      expect(details).toEqual({ ...group, photoIds: input.photoIds, unavailable: 0 })

      const changes = {
        add: [second.id],
        remove: input.photoIds,
        revision: group.revision,
        title: "Op de stadsmuur",
      }

      const changed = yield* api(path, "PATCH", changes)

      const updated = yield* json(changed)

      expect(updated).toEqual({
        id: group.id,
        photoIds: [second.id],
        photos: 1,
        revision: 2,
        title: changes.title,
        unavailable: 0,
      })

      expect((yield* api(path, "PATCH", { revision: 1, title: "Stale" })).status).toBe(409)

      expect(
        (yield* api(path, "PATCH", { add: [third.id, Str.repeat("0", 32)], revision: 2, title: "Ongeldig" }))
          .status,
      ).toBe(409)

      expect((yield* photos(filter)).photos).toEqual([second])

      expect((yield* api(path + "?revision=1", "DELETE")).status).toBe(409)

      expect((yield* api(path + "?revision=2", "DELETE")).status).toBe(204)

      expect((yield* api(path + "?revision=2", "DELETE")).status).toBe(404)

      expect((yield* photos(filter)).photos).toEqual([])

      expect((yield* photos()).photos).toEqual([first, second, third])
    }),
)

it.live("validates the full membership before making any change and paginates saved groups", ({ library }) =>
  Effect.gen(function* () {
    const { api } = library

    yield* library.scan()

    const [photo] = (yield* library.photos()).photos

    for (const photoIds of [[], [photo.id, photo.id]]) {
      expect(
        (yield* api("/groups", "POST", { photoIds, requestId: yield* library.uuid, title: "Ongeldig" }))
          .status,
      ).toBe(400)
    }

    expect(
      (yield* api("/groups", "POST", {
        photoIds: [photo.id, Str.repeat("0", 32)],
        requestId: yield* library.uuid,
        title: "Onbekend",
      })).status,
    ).toBe(404)

    const remaining = yield* api("/groups").pipe(Effect.flatMap(json))

    expect(remaining).toEqual({ groups: [], next: null })

    for (const title of ["Kroatië", "Zomer"]) {
      expect(
        (yield* api("/groups", "POST", { photoIds: [photo.id], requestId: yield* library.uuid, title }))
          .status,
      ).toBe(200)
    }

    const page = yield* library.groups("?limit=1")

    expect(page.groups).toHaveLength(1)
    expect(page.next).toBe(page.groups[0].id)

    const next = yield* library.groups("?limit=1&after=" + page.next)

    expect(next.groups).toHaveLength(1)

    expect(next.groups[0].id).not.toBe(page.next)

    expect(next.next).toBeNull()
  }),
)

it.live(
  "deduplicates concurrent and delayed creation retries without conflating intentional copies",
  ({ drive, library }) =>
    Effect.gen(function* () {
      drive.responders.set("/items/camera/children", () => Response.json({ value: [picture(1), picture(2)] }))

      yield* library.scan()

      const photoIds = Arr.map((yield* library.photos()).photos, (item) => item.id)

      const requestId = yield* library.uuid
      const input = { photoIds, title: "Dubrovnik" }

      const [first, retry] = yield* Effect.all(
        [
          library.createGroup(input, requestId),
          library.createGroup({ ...input, photoIds: Arr.reverse(photoIds) }, requestId),
        ],
        { concurrency: "unbounded" },
      )

      expect(retry).toEqual(first)

      expect((yield* library.groups()).groups).toEqual([first])

      expect((yield* library.api("/groups", "POST", { ...input, requestId, title: "Split" })).status).toBe(
        409,
      )

      const copy = yield* library.createGroup(input)

      expect(copy.id).not.toBe(first.id)

      expect((yield* library.api("/groups/" + first.id + "?revision=1", "DELETE")).status).toBe(204)

      expect((yield* library.api("/groups", "POST", { ...input, requestId })).status).toBe(409)

      expect((yield* library.groups()).groups).toEqual([copy])
    }),
)

it.live(
  "preserves unavailable members across renames and edits, then restores the same memberships",
  ({ drive, library }) =>
    Effect.gen(function* () {
      const path = "/items/camera/children"
      const all = [picture(1), picture(2), picture(3)]

      drive.responders.set(path, () => Response.json({ value: all }))

      yield* library.scan()

      const [a, b, c] = (yield* library.photos()).photos

      const group = yield* library.createGroup({ photoIds: [a.id, b.id], title: "Augustus" })

      const change = (patch: unknown) => library.api("/groups/" + group.id, "PATCH", patch)
      const filtered = Arr.filter(all, (item) => item.name !== b.name)

      drive.responders.set(path, () => Response.json({ value: filtered }))

      drive.responders.set("/items/image-1", () => new Response(null, { status: 404 }))

      yield* library.scan()

      yield* library.checkScan({ complete: true, removed: 1 })

      const partial = yield* library.group(group.id)

      expect(partial).toMatchObject({ photoIds: [a.id], revision: 1, unavailable: 1 })

      const renamed = yield* change({ revision: partial.revision, title: "Kroatië" })

      const renamedGroup = yield* json(renamed)

      expect(renamedGroup).toMatchObject({ photoIds: [a.id], revision: 2, unavailable: 1 })

      expect((yield* change({ remove: [b.id], revision: 2 })).status).toBe(409)

      expect((yield* change({ add: [c.id], remove: [a.id], revision: 2 })).status).toBe(200)

      drive.responders.set(path, () => Response.json({ value: all }))

      yield* library.scan()

      const stored = yield* library.group(group.id)

      expect(stored).toEqual({
        id: group.id,
        photoIds: [b.id, c.id],
        photos: 2,
        revision: 3,
        title: "Kroatië",
        unavailable: 0,
      })
    }),
)

it.live(
  "applies only one competing revision and rejects destructive or contradictory edits",
  ({ drive, library }) =>
    Effect.gen(function* () {
      drive.responders.set("/items/camera/children", () => Response.json({ value: [picture(1), picture(2)] }))

      yield* library.scan()

      const [a, b] = (yield* library.photos()).photos

      const group = yield* library.createGroup({ photoIds: [a.id], title: "Reis" })

      const patch = (input: unknown) => library.api("/groups/" + group.id, "PATCH", input)

      expect((yield* patch({ add: [b.id], remove: [b.id], revision: 1 })).status).toBe(400)

      expect((yield* patch({ remove: [a.id], revision: 1 })).status).toBe(409)

      expect((yield* patch({ photoIds: [b.id], revision: 1 })).status).toBe(400)

      const before = yield* library.group(group.id)

      const competing = yield* Effect.all(
        [
          patch({ add: [b.id], revision: before.revision }),
          patch({ revision: before.revision, title: "Kroatië" }),
        ],
        { concurrency: "unbounded" },
      )

      expect(
        Arr.sort(
          Arr.map(competing, (response) => response.status),
          Order.Number,
        ),
      ).toEqual([200, 409])

      const after = yield* library.group(group.id)

      expect(after.revision).toBe(2)
      expect(after.photoIds).toEqual(after.title === "Reis" ? [a.id, b.id] : [a.id])

      expect((yield* patch({ revision: 1, title: "Oud" })).status).toBe(409)

      const unchanged = yield* library.group(group.id)

      expect(unchanged).toEqual(after)
    }),
)
