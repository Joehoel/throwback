import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Array as Arr, Config, Effect, FileSystem, Schema, Stdio, Stream } from "effect"
import { OpenApi } from "effect/http-api"
import { ChildProcess } from "effect/process"

import { publicApi } from "../src/api.ts"

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }))
const path = "openapi.json"
const run = ChildProcess.make({ stderr: "inherit", stdout: "inherit" })

const checkCompatibility = Effect.gen(function* () {
  const base = yield* Config.NonEmptyString("OPENAPI_BASE").pipe(Config.withDefault("HEAD"))
  const files = yield* ChildProcess.make`git ls-tree --name-only --end-of-options ${base} -- ${path}`
  const present = yield* Stream.runCount(files.stdout)
  const code = yield* files.exitCode

  if (code !== 0) {
    return yield* Effect.fail("Missing OpenAPI base commit " + base)
  }

  const previous = present === 0 ? path : base + ":packages/protocol/" + path

  const diff =
    yield* run`bun run oasdiff breaking ${previous} ${path} --allow-external-refs=false --fetch=false --fail-on WARN`

  const status = yield* diff.exitCode

  if (status !== 0) {
    return yield* Effect.fail("The v1 OpenAPI compatibility check failed.")
  }
}).pipe(Effect.scoped)

const generate = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const args = yield* Stdio.Stdio.use((stdio) => stdio.args)
  const json = yield* publicApi.pipe(OpenApi.fromApi, encode)
  const contents = json + "\n"

  if (Arr.contains(args, "--write")) {
    return yield* fs.writeFileString(path, contents)
  }

  const current = yield* fs.readFileString(path)

  if (current !== contents) {
    return yield* Effect.fail("Stale OpenAPI schema. Run vp run openapi and commit the result.")
  }

  yield* checkCompatibility
})

generate.pipe(Effect.provide(BunServices.layer), BunRuntime.runMain)
