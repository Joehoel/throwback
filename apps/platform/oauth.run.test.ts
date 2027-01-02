import { NodeServices } from "@effect/platform-node"
import { expect, makeMethods } from "@effect/vitest"
import { Effect, Exit, FileSystem, Layer, Schema, String as Str } from "effect"

import { prepareClient } from "./oauth.run.ts"
import { oauthTest, tokens } from "./src/oauth/runtime.fixture.ts"

const it = makeMethods(oauthTest)
const redirect = "https://executor.test/api/oauth/callback"
const name = "Executor"

const readClient = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      clientId: Schema.NonEmptyString,
      clientSecret: Schema.NonEmptyString,
    }),
  ),
)

const readBulk = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Tuple([Schema.Struct({ key: Schema.String, value: Schema.String })])),
)

it.beforeAll(({ database }) => database.runtime.ready)

it.live(
  "prepares a private client and a separate import usable by the real authorization server",
  ({ client, database: { runtime }, grant, request }) =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer)
      const fs = yield* Effect.provideContext(FileSystem.FileSystem, services)
      const parent = yield* fs.makeTempDirectoryScoped()
      const directory = parent + "/executor"

      const generate = (uri: string, filesystem = fs) =>
        prepareClient({ directory, name, redirect: uri }).pipe(
          Effect.provideService(FileSystem.FileSystem, filesystem),
          Effect.provideContext(services),
        )

      for (const uri of [
        "http://client.test",
        "https://host.test/*",
        "https://user@host.test",
        "https://host.test/#",
      ]) {
        yield* Effect.flip(generate(uri))
      }

      const interrupted = yield* generate(redirect, {
        ...fs,
        writeFileString: (file, value, options) =>
          Str.endsWith(file, "/client.json") ? Effect.interrupt : fs.writeFileString(file, value, options),
      }).pipe(Effect.exit)

      expect(Exit.hasInterrupts(interrupted)).toBe(true)

      const exists = yield* fs.exists(directory)

      expect(exists).toBe(false)

      yield* generate(redirect)

      const secret = directory + "/client.json"
      const records = directory + "/kv.json"
      const contents = yield* fs.readFileString(secret)
      const credentials = yield* readClient(contents)
      const [entry] = yield* fs.readFileString(records).pipe(Effect.flatMap(readBulk))

      expect((yield* fs.stat(directory)).mode % 0o1000).toBe(0o700)
      expect((yield* fs.stat(secret)).mode % 0o1000).toBe(0o600)
      expect((yield* fs.stat(records)).mode % 0o1000).toBe(0o600)
      expect(entry.key).toBe("client:" + credentials.clientId)
      expect(entry.value).not.toContain(credentials.clientSecret)

      const kv = yield* Effect.promise(() => runtime.getKVNamespace("OAUTH_KV"))

      yield* Effect.promise(() => kv.put(entry.key, entry.value))

      client.params.set("client_id", credentials.clientId)

      const start = () => request("/oauth/authorize?" + client.params.toString())

      expect((yield* start()).status).toBe(400)

      client.params.set("redirect_uri", redirect)

      const { code } = yield* grant("e", ["library:read"])
      const issued = yield* client.exchange(code, { credentials }).pipe(Effect.flatMap(tokens))

      expect(issued.scope).toBe("library:read")

      yield* Effect.flip(generate(redirect))

      const after = yield* fs.readFileString(secret)

      expect(after).toBe(contents)
    }).pipe(Effect.scoped),
)
