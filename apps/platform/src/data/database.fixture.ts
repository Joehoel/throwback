import { splitSqliteStatements } from "@alchemy.run/sql/SqlFile"
import { D1Client } from "@effect/sql-d1"
import { expect, makeMethods, test } from "@effect/vitest"
import { Array as Arr, Context, Effect, Layer, ManagedRuntime, Record, Order, Schema } from "effect"
import { SqlSchema } from "effect/sql"
import { SqlClient } from "effect/sql/SqlClient"
import type { Statement } from "effect/sql/Statement"
import { Miniflare } from "miniflare"

import { cryptography } from "../auth/crypto.ts"
import { compatibility } from "../compatibility.ts"
import { authentication, library } from "../limits.ts"
import { database } from "./database.ts"

const migrations = import.meta.glob<string>("../../migrations/*.sql", {
  eager: true,
  import: "default",
  query: "?raw",
})

export const workerConfig = () =>
  ({
    ...compatibility,
    env: {
      AUTH_LIMIT: {
        namespace: String(authentication.namespaceId),
        simple: authentication.simple,
        type: "rate-limit",
      },
      DB: { type: "d1" },
      LIBRARY_LIMIT: { namespace: String(library.namespaceId), simple: library.simple, type: "rate-limit" },
      OAUTH_KV: { type: "kv" },
    },
    manifest: {
      mainModule: "worker.js",
      modules: { "worker.js": { contents: "export default {}", type: "esm" } },
    },
    name: "throwback",
  }) as const

export const firstRow = <A>(statement: Statement<A>) => Effect.map(statement, (rows) => rows[0] ?? null)

const textCell = Schema.decodeUnknownEffect(Schema.Tuple([Schema.Tuple([Schema.NonEmptyString])]))

export const singleText = (statement: Statement<unknown>) =>
  statement.values.pipe(
    Effect.flatMap(textCell),
    Effect.map(([[value]]) => value),
  )

const count = SqlSchema.findOne({
  execute: Effect.fnUntraced(function* (table) {
    const sql = yield* SqlClient

    return yield* sql`SELECT count(*) AS n FROM ${sql(table)}`
  }),
  Request: Schema.String,
  Result: Schema.Struct({ n: Schema.Natural }),
})

export const checkRows = Effect.fnUntraced(function* (table: string, expected: number) {
  const { n } = yield* count(table)

  expect(n).toBe(expected)
})

type DatabaseServices = SqlClient | Layer.Success<typeof cryptography>

export const migrate = Effect.fn("Test.migrate")(function* <E = never>({
  before,
  onCleanup,
  runtime,
}: {
  before?: (name: string) => Effect.Effect<void, E, DatabaseServices>
  onCleanup: (close: () => Promise<void>) => void
  runtime: Miniflare
}) {
  const binding = yield* Effect.promise(() => runtime.getD1Database("DB"))
  const client = database(binding).pipe(Layer.merge(cryptography), ManagedRuntime.make)

  onCleanup(() => client.dispose())

  const context = yield* client.contextEffect
  const db = Context.get(context, D1Client.D1Client)
  const withDatabase = Effect.provideContext(context)

  for (const name of Arr.sort(Record.keys(migrations), Order.String)) {
    if (before !== undefined) {
      yield* withDatabase(before(name))
    }

    const statements = splitSqliteStatements(migrations[name])

    yield* db.batch(Arr.map(statements, (statement) => db.unsafe(statement)))
  }

  return { db, withDatabase }
})

export const runtimeTest = test
  .extend("config", { scope: "file" }, () => workerConfig())
  .extend("runtime", { scope: "file" }, ({ config }, { onCleanup }) => {
    const runtime = new Miniflare({ cf: false, workers: [{ config }] })

    onCleanup(() => runtime.dispose())

    return runtime
  })

export const databaseTest = runtimeTest
  .extend("database", { scope: "file" }, ({ runtime }, { onCleanup }) =>
    Effect.runPromise(migrate({ onCleanup, runtime })),
  )
  .extend("clean", ({ database }) => {
    const { db } = database

    return db
      .batch([db`DELETE FROM auth_challenges`, db`DELETE FROM invitations`, db`DELETE FROM accounts`])
      .pipe(Effect.as(database), Effect.runPromise)
  })
  .extend("db", ({ clean }) => clean.db)
  .extend("withDatabase", ({ clean }) => clean.withDatabase)

export const it = makeMethods(databaseTest)
