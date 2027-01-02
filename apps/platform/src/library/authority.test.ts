import { expect } from "@effect/vitest"
import { Effect } from "effect"

import { checkRows } from "../data/database.fixture.ts"
import { owner } from "../data/database.ts"
import { CurrentPrincipal } from "./access.ts"
import { it } from "./library.fixture.ts"
import { library as core } from "./operations.ts"

it.live("protects the core even when a caller skips the HTTP adapter", ({ drive, library, withDatabase }) =>
  Effect.gen(function* () {
    yield* library.scan()

    const [photo] = (yield* library.photos()).photos
    const calls = drive.calls.length
    const account = owner(drive.account.sessionHash)
    const readOnly = Effect.provideService(CurrentPrincipal, { account, scopes: ["library:read"] })
    const writeOnly = Effect.provideService(CurrentPrincipal, { account, scopes: ["metadata:write"] })
    const correction = core.correct(photo.id, { changes: { title: "Private" }, revision: photo.revision })
    const group = { photoIds: [photo.id], requestId: yield* library.uuid, title: "Test" }

    expect((yield* readOnly(core.photos())).photos).toEqual([photo])
    expect((yield* correction.pipe(writeOnly, Effect.flip)).reason).toBe("AccessDenied")

    const rejected = yield* Effect.all(
      [
        core.preview(photo.id, photo.revision).pipe(Effect.flip),
        correction.pipe(Effect.flip),
        core.createGroup(group).pipe(Effect.flip),
        core.changeGroup(photo.id, { revision: 1, title: "Test" }).pipe(Effect.flip),
        core.deleteGroup(photo.id, 1).pipe(Effect.flip),
        core.sync(photo.sourceId).pipe(Effect.flip),
      ],
      { concurrency: 1 },
    ).pipe(readOnly, drive.provide)

    for (const result of rejected) {
      expect(result.reason).toBe("AccessDenied")
    }

    expect(drive.calls).toHaveLength(calls)
    expect(drive.launches).toEqual([])
    expect((yield* library.photos()).photos).toEqual([photo])

    yield* checkRows("photo_groups", 0)
  }).pipe(withDatabase),
)

it.live(
  "coalesces overlapping starts without exposing the scan checkpoint or manual controls",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const { checkpoint, id } = library.source

      const grant = Effect.provideService(CurrentPrincipal, {
        account: owner(drive.account.sessionHash),
        scopes: ["library:read", "sync:write"],
      })

      const options = { checkpoint: checkpoint!, restart: true }

      const [first, second] = yield* Effect.all([core.sync(id), core.sync(id)], { concurrency: 2 }).pipe(
        grant,
        drive.provide,
      )

      expect(first.id).toBe(second.id)
      expect(first.status).toBe("queued")

      const current = yield* core.syncStatus(id).pipe(grant)
      const [source] = yield* core.sources.pipe(grant)

      expect(source).not.toHaveProperty("checkpoint")
      expect((yield* core.sourceState.pipe(grant, Effect.flip)).reason).toBe("AccessDenied")

      expect(current).toEqual(first)

      expect((yield* core.syncStep(id, options).pipe(grant, drive.provide, Effect.flip)).reason).toBe(
        "AccessDenied",
      )

      expect((yield* core.sync(id, options).pipe(grant, drive.provide, Effect.flip)).reason).toBe(
        "AccessDenied",
      )

      yield* checkRows("photo_sync_runs", 1)
    }).pipe(withDatabase),
)
