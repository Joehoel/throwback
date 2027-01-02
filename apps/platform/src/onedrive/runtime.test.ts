import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown"
import { NodeServices } from "@effect/platform-node"
import { expect, makeMethods, test } from "@effect/vitest"
import { Array as Arr, Effect, Layer, Record, Schedule, Schema, String as Str } from "effect"
import { Miniflare, Response as WorkerResponse, type Request as WorkerRequest } from "miniflare"
import { build } from "vite-plus"

import { encode, json, origin, readBody } from "../api.fixture.ts"
import { migrate, workerConfig } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { Photos, Source, SyncRun } from "../protocol/library.ts"
import { Preview } from "../protocol/onedrive.ts"
import { bindings, microsoft } from "./drive.fixture.ts"

const manifest = (
  mainModule: string,
  scripts: ReadonlyArray<{ readonly content: string; readonly path: string }>,
) => ({
  mainModule,
  modules: Record.fromIterableWith(scripts, ({ content, path }) => [
    path,
    { contents: content, type: "esm" as const },
  ]),
})

const platformBundle = Effect.gen(function* () {
  const output = yield* Effect.promise(() =>
    build({
      build: {
        lib: { entry: import.meta.dirname + "/../worker.ts", formats: ["es"] },
        minify: false,
        target: "esnext",
        write: false,
      },
      configFile: false,
      envFile: false,
      logLevel: "silent",
    }),
  )

  const result = Arr.isArray(output) ? output[0] : output

  if (!("output" in result)) {
    return yield* Effect.die("Expected a Worker bundle")
  }

  const chunks = Arr.filter(result.output, (chunk) => chunk.type === "chunk")
  const entries = Arr.filter(chunks, (chunk) => chunk.isEntry)

  if (entries.length !== 1 || chunks.length !== result.output.length) {
    return yield* Effect.die("Expected one Worker entry and JavaScript modules")
  }

  const scripts = Arr.map(chunks, ({ code, fileName }) => ({ content: code, path: fileName }))

  return { ...workerConfig(), manifest: manifest(entries[0].fileName, scripts) }
})

const modules = Schema.decodeUnknownEffect(
  Schema.NonEmptyArray(Schema.Struct({ content: Schema.String, path: Schema.String })),
)

const workflowManifest = Effect.gen(function* () {
  const worker = yield* WorkerBundle
  const { compatibilityDate: date } = workerConfig()

  const { files } = yield* worker.build({
    compatibility: { date, flags: [] },
    entry: {
      exports: {
        NativeEngine: {
          kind: "workflow",
          make: () => Effect.die("Workflows must run in the bundled Worker"),
        },
      },
      kind: "effect",
    },
    extraOptions: undefined,
    id: "LibrarySync",
    main: import.meta.dirname + "/../../sync.run.ts",
    stack: { name: "Throwback", stage: "test" },
  })

  const scripts = yield* modules(Arr.filter(files, (file) => Str.endsWith(file.path, ".js")))

  return manifest(scripts[0].path, scripts)
})

const workers = Effect.gen(function* () {
  const services = yield* Layer.build(NodeServices.layer)

  return yield* Effect.all({ config: platformBundle, workflow: workflowManifest }, { concurrency: 2 }).pipe(
    Effect.provideContext(services),
  )
}).pipe(Effect.scoped)

const runtimeTest = test
  .extend("workers", { scope: "file" }, () => Effect.runPromise(workers))
  .extend("runtime", { scope: "file" }, ({ workers }, { onCleanup }) => {
    const { config, workflow } = workers
    const { dispatch, responders } = microsoft()

    responders.set("/items/camera/delta", (request) => {
      const url = new URL(request.url)

      url.searchParams.set("token", "current")

      return Response.json({ "@odata.deltaLink": url.href, value: [] })
    })

    const dev = {
      outboundService: {
        handler: (request: WorkerRequest) =>
          Effect.gen(function* () {
            const body = request.body === null ? null : yield* Effect.promise(() => request.text())

            const reply = yield* dispatch(
              new Request(request.url, {
                body,
                headers: Record.fromEntries(request.headers),
                method: request.method,
              }),
            )

            const content = yield* Effect.promise(() => reply.arrayBuffer())

            return new WorkerResponse(content, {
              headers: Record.fromEntries(reply.headers),
              status: reply.status,
            })
          }).pipe(Effect.runPromise),
        type: "fetcher",
      },
    } as const

    const name = "indexer"
    const db = { id: "library", type: "d1" } as const

    const env = {
      AUTH_ORIGIN: { type: "text", value: origin },
      ONEDRIVE_CLIENT_ID: { type: "text", value: bindings.ONEDRIVE_CLIENT_ID },
      ONEDRIVE_CLIENT_SECRET: { type: "text", value: bindings.ONEDRIVE_CLIENT_SECRET },
      SOURCE_ENCRYPTION_KEY: { type: "text", value: bindings.SOURCE_ENCRYPTION_KEY },
    } as const

    const runtime = new Miniflare({
      cf: false,
      workers: [
        {
          config: {
            ...config,
            env: { ...config.env, ...env, DB: db, SYNC: { type: "worker", worker: name } },
          },
          dev,
        },
        {
          config: {
            compatibilityDate: config.compatibilityDate,
            env: {
              ...env,
              Database: db,
              NativeEngine: { exportName: "NativeEngine", name: "test-sync", type: "workflow", worker: name },
            },
            manifest: workflow,
            name,
          },
          dev,
        },
      ],
    })

    onCleanup(() => runtime.dispose())

    return runtime
  })
  .extend(
    "request",
    ({ runtime }) =>
      (url: string, init: Parameters<typeof runtime.dispatchFetch>[1]) =>
        Effect.promise(() => runtime.dispatchFetch(url, init)),
  )
  .extend("account", { scope: "file" }, ({ runtime }, { onCleanup }) =>
    migrate({ onCleanup, runtime }).pipe(
      Effect.flatMap(({ db, withDatabase }) =>
        withDatabase(createAccount("t")).pipe(Effect.map(({ cookie }) => ({ cookie, db }))),
      ),
      Effect.runPromise,
    ),
  )

const it = makeMethods(runtimeTest)

it.beforeAll(({ runtime }) => runtime.ready)

it.live("loads the public contract and bundled Scalar module in workerd", ({ request }) =>
  Effect.gen(function* () {
    const schema = yield* request(origin + "/api/v1/openapi.json", {})
    const docs = yield* request(origin + "/api/v1/docs", {})
    const contract = yield* json(schema)
    const page = yield* Effect.promise(() => docs.text())

    expect(contract).toMatchObject({ info: { title: "Throwback API" }, openapi: "3.1.0" })
    expect(page).toContain("window.Scalar.createApiReference")
  }),
)

it.live(
  "indexes a drive via native RPC, recovers a lost dispatch on cron and reads the photo in workerd",
  ({ account: { cookie, db }, request, runtime }) =>
    Effect.gen(function* () {
      const headers = { "Content-Type": "application/json", Cookie: cookie, Origin: origin }
      const api = origin + "/api/onedrive"

      const start = yield* request(api + "/connect", { body: "{}", headers, method: "POST" })

      const { url } = yield* readBody(Schema.Struct({ url: Schema.String }))(start)

      const state = new URL(url).searchParams.get("state")

      const callback = yield* request(api + "/callback?code=example&state=" + state, {
        headers,
        redirect: "manual",
      })

      expect(callback.headers.get("Location")).toBe("/account/onedrive?result=linked")

      const response = yield* request(api + "/preview", {
        body: yield* encode({ cursor: null, month: "2024-08" }),
        headers,
        method: "POST",
      })

      expect(response.status).toBe(200)

      const preview = yield* readBody(Preview)(response)

      expect(preview.photos[0].image).toBe("data:image/jpeg;base64,/9j/2Q==")

      const library = origin + "/api/library"

      const sources = yield* request(library + "/sources", { headers })

      const [source] = yield* readBody(Schema.Array(Source))(sources)

      const syncPath = library + "/sources/" + source.id + "/sync"

      const sync = yield* request(syncPath, {
        body: yield* encode({ checkpoint: source.checkpoint }),
        headers,
        method: "POST",
      })

      expect(sync.status).toBe(202)

      const job = yield* readBody(SyncRun)(sync)

      const waitForSync = request(syncPath, { headers }).pipe(
        Effect.flatMap(readBody(SyncRun)),
        Effect.repeat({
          schedule: Schedule.spaced("100 millis"),
          while: ({ status }) => status === "queued" || status === "running",
        }),
        Effect.timeout("5 seconds"),
      )

      const completed = yield* waitForSync

      expect(completed).toMatchObject({
        changed: 1,
        id: job.id,
        pages: 2,
        received: 1,
        removed: 0,
        status: "completed",
      })

      const [lost] = yield* db`UPDATE photo_sync_runs SET id=lower(hex(randomblob(16))),
        status='queued', updated_at=unixepoch()-86400, pages=0, received=0, changed=0,
        initial_checkpoint = (SELECT checkpoint FROM photo_catalogs WHERE id = catalog_id)
        RETURNING id`

      const worker = yield* Effect.promise(() => runtime.getWorker("indexer"))
      const tick = yield* Effect.promise(() => worker.scheduled({ cron: "*/5 * * * *" }))

      expect(tick.outcome).toBe("ok")

      const recovered = yield* waitForSync

      expect(recovered).toMatchObject({ changed: 0, id: lost.id, pages: 1, status: "completed" })

      const responsePage = yield* request(library + "/photos?from=2024-08-01&before=2024-09-01", {
        headers,
      })

      expect(responsePage.headers.get("Cache-Control")).toBe("no-store")

      const {
        photos: [photo],
      } = yield* readBody(Photos)(responsePage)

      const path = library + "/photos/" + photo.id

      const thumbnail = yield* request(path + "/preview?revision=" + photo.revision, { headers })

      const image = yield* json(thumbnail)

      expect(image).toEqual({ image: preview.photos[0].image })

      const correction = yield* request(path + "/correction", {
        body: yield* encode({ changes: { title: "Kroatië" }, revision: photo.revision }),
        headers,
        method: "PATCH",
      })

      const updated = yield* json(correction)

      expect(updated).toMatchObject({
        metadata: { title: "Kroatië" },
        original: { title: null },
        revision: 2,
      })
    }),
)
