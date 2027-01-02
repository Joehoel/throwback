import { expect, makeMethods } from "@effect/vitest"
import { Group, GroupDetails, type CreateGroup } from "@throwback/protocol/groups"
import { PhotoDetails } from "@throwback/protocol/photo"
import { Array as Arr, Effect, Option, Schema } from "effect"
import { SecureRandom } from "effect/crypto"

import { readBody } from "../api.fixture.ts"
import { driveTest } from "../onedrive/drive.fixture.ts"
import { Photos, Source, SyncRun, SyncStep } from "../protocol/library.ts"

const read = <S extends Schema.Decoder<unknown>>(schema: S, status = 200) => {
  const decode = readBody(schema)

  return (response: Response) => {
    expect(response.status).toBe(status)

    return decode(response)
  }
}

const readSources = read(Schema.Array(Source))
const readJob = read(SyncRun, 202)
const readStatus = read(Schema.NullOr(SyncRun))
const readPage = read(SyncStep)
const readPhotos = read(Photos)
const readPhoto = read(PhotoDetails)
const readGroup = read(GroupDetails)
const readCreated = read(Group)
const readGroups = read(Schema.Struct({ groups: Schema.Array(Group), next: Schema.NullOr(Schema.String) }))

export const libraryTest = driveTest.extend("library", ({ drive }) =>
  Effect.gen(function* () {
    const linked = yield* drive.link()

    expect(linked.headers.get("Location")).toBe("/account/onedrive?result=linked")

    const api = (path: string, method = "GET", payload?: unknown, cookie?: string) =>
      drive.call("/api/library" + path, method, payload, cookie)

    const sources = Effect.flatMap(api("/sources"), readSources)
    const [source] = yield* sources

    const runPath = "/sources/" + source.id + "/sync"
    const syncPath = runPath + "/step"

    const start = (checkpoint = source.checkpoint, restart = false) =>
      Effect.flatMap(api(runPath, "POST", { checkpoint, restart }), readJob)

    const status = Effect.flatMap(api(runPath), readStatus)

    const sync = Effect.fnUntraced(function* (restart = false) {
      const active = yield* sources
      const current = Arr.findFirst(active, ({ id }) => id === source.id).pipe(Option.getOrUndefined)

      return yield* api(syncPath, "POST", { checkpoint: current?.checkpoint ?? source.checkpoint, restart })
    })

    const scan = (restart = false) => Effect.flatMap(sync(restart), readPage)

    const checkScan = Effect.fnUntraced(function* (expected: Partial<typeof SyncStep.Type>, restart = false) {
      const result = yield* scan(restart)

      expect(result).toMatchObject(expected)
    })

    const checkStatus = Effect.fnUntraced(function* (expected: Partial<typeof SyncRun.Type>) {
      const current = yield* status

      expect(current).toMatchObject(expected)
    })

    const photos = (query = "") => Effect.flatMap(api("/photos" + query), readPhotos)
    const details = (id: string) => Effect.flatMap(api("/photos/" + id), readPhoto)

    const correct = (id: string, revision: number, changes: unknown, reviewed = false) =>
      api("/photos/" + id + "/correction", "PATCH", { changes, reviewed, revision })

    const preview = (id: string, revision: number) => api("/photos/" + id + "/preview?revision=" + revision)

    const uuid = drive.provide(SecureRandom.SecureRandom.use((random) => random.uuidV4()))

    const createGroup = Effect.fnUntraced(function* (
      input: Omit<typeof CreateGroup.Type, "requestId">,
      requestId?: string,
    ) {
      const key = requestId ?? (yield* uuid)
      const created = yield* api("/groups", "POST", { ...input, requestId: key })

      return yield* readCreated(created)
    })

    const group = (id: string) => Effect.flatMap(api("/groups/" + id), readGroup)
    const groups = (query = "") => Effect.flatMap(api("/groups" + query), readGroups)

    return {
      api,
      checkScan,
      checkStatus,
      correct,
      createGroup,
      details,
      group,
      groups,
      photos,
      preview,
      runPath,
      scan,
      source,
      sources,
      start,
      status,
      sync,
      syncPath,
      uuid,
    }
  }).pipe(Effect.runPromise),
)

libraryTest.beforeAll(({ runtime }) => runtime.ready)

export const it = makeMethods(libraryTest)
