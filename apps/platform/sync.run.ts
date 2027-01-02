import { QueryDatabase, QueryDatabaseBinding } from "@alchemy.run/cloudflare/D1"
import { D1Layer } from "@alchemy.run/cloudflare/D1/SQL"
import { cron, CronEventSourceLive } from "@alchemy.run/cloudflare/Workers/CronEventSource"
import { Worker } from "@alchemy.run/cloudflare/Workers/Worker"
import { NativeEngine } from "@alchemy.run/cloudflare/Workflows/NativeEngine"
import { WorkerEnvironment } from "alchemy/Workers/WorkerEnvironment"
import { layer, RunWorkflow } from "alchemy/Workflows"
import { Context, Effect, Layer } from "effect"

import { Database, observability, sourceBindings } from "./resources.ts"
import { failure } from "./src/library/boundary.ts"
import { dispatchSync, SyncEngine } from "./src/library/recovery.ts"
import { syncLog } from "./src/library/telemetry.ts"
import { executeSync, PhotoSync } from "./src/library/workflow.ts"
import { providers, type ProviderBindings } from "./src/providers.ts"

const services = Layer.unwrap(
  Effect.gen(function* () {
    const db = yield* QueryDatabase(Database)
    const env: ProviderBindings = yield* WorkerEnvironment

    return providers(env).pipe(Layer.provideMerge(D1Layer(db)))
  }),
).pipe(Layer.provide(QueryDatabaseBinding))

const live = layer(PhotoSync, executeSync).pipe(
  Layer.provideMerge([NativeEngine, CronEventSourceLive]),
  Layer.provideMerge(services),
)

const runtime = Effect.gen(function* () {
  const context = yield* Layer.build(live)
  const workflow = yield* Effect.provideContext(RunWorkflow(PhotoSync), context)

  const engine = Context.add(context, SyncEngine, {
    inspect: Effect.fn("LibrarySync.inspect")(
      function* (task) {
        const executionId = yield* PhotoSync.executionId(task)
        const status = yield* workflow.get(executionId).status

        if (status._tag === "NotStarted") {
          return "absent" as const
        }

        if (status._tag === "Running") {
          return "active" as const
        }

        return "ended" as const
      },
      Effect.catchDefect(() => failure("Unavailable")),
    ),
    start: (task) =>
      workflow.start(task).pipe(
        Effect.asVoid,
        Effect.catchDefect(() => failure("Unavailable")),
      ),
  })

  yield* cron("*/5 * * * *", () =>
    dispatchSync().pipe(
      Effect.provideContext(engine),
      Effect.catch(() => syncLog("Error", "sync.reconciliation_unavailable")),
    ),
  ).pipe(Effect.provideContext(context))

  return { start: (runId: string) => dispatchSync(runId).pipe(Effect.provideContext(engine)) }
})

export default class LibrarySync extends Worker<LibrarySync>()(
  "LibrarySync",
  Effect.map(sourceBindings, (env) => ({
    dev: { port: 1338 },
    env,
    main: import.meta.url,
    observability,
    workersDev: false,
  })),
  runtime,
) {}
