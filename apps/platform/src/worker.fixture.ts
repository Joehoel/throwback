import { Array as Arr, Effect, Record } from "effect"
import { build } from "vite-plus"

import { workerConfig } from "./data/database.fixture.ts"

export const manifest = ({
  mainModule,
  scripts,
}: {
  mainModule: string
  scripts: ReadonlyArray<{ readonly content: string; readonly path: string }>
}) => ({
  mainModule,
  modules: Record.fromIterableWith(scripts, ({ content, path }) => [
    path,
    { contents: content, type: "esm" as const },
  ]),
})

export const platformBundle = Effect.fnUntraced(function* (entry = "/worker.ts") {
  const output = yield* Effect.promise(() =>
    build({
      build: {
        lib: { entry: import.meta.dirname + entry, formats: ["es"] },
        minify: false,
        rolldownOptions: { external: ["cloudflare:workers"] },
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

  return { ...workerConfig(), manifest: manifest({ mainModule: entries[0].fileName, scripts }) }
})
