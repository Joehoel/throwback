import { NodeRuntime, NodeServices } from "@effect/platform-node"
import {
  Config,
  Console,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Redacted,
  Schema,
  String as Str,
} from "effect"
import { Miniflare } from "miniflare"

import { workerManifest } from "./src/bundle.ts"
import { compatibility } from "./src/compatibility.ts"
import { Name } from "./src/protocol/passkeys.ts"

const callback = Schema.URLFromString.check(
  Schema.makeFilter(
    (url) =>
      url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      !Str.includes(url.href, "#") &&
      !Str.includes(url.href, "*"),
  ),
)

const decode = Schema.decodeUnknownEffect(
  Schema.Struct({
    directory: Schema.NonEmptyString,
    name: Name,
    redirect: callback,
  }),
)

const credentials = Schema.Struct({
  clientId: Schema.NonEmptyString,
  clientSecret: Schema.RedactedFromValue(Schema.NonEmptyString),
})

const read = Schema.decodeUnknownEffect(credentials)
const serialize = Schema.encodeEffect(Schema.fromJsonString(credentials))

const bulk = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.String }))),
)

const local = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({ catch: () => "registration_failed" as const, try: operation })

export const prepareClient = Effect.fn("OAuth.prepareClient")(function* (options: {
  directory: string
  name: string
  redirect: string
}) {
  const { directory, name, redirect } = yield* decode(options)
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const manifest = yield* workerManifest("/oauth/provision.ts")

  const config = {
    ...compatibility,
    env: {
      AUTH_ORIGIN: { type: "text", value: "https://throwback.dev" },
      CLIENT_NAME: { type: "text", value: name },
      OAUTH_KV: { type: "kv" },
      REDIRECT_URI: { type: "text", value: redirect.href },
    },
    manifest,
    name: "register",
  } as const

  const worker = yield* Effect.acquireRelease(
    Effect.sync(() => new Miniflare({ cf: false, workers: [{ config }] })),
    (worker) => Effect.promise(() => worker.dispose()),
  )

  const response = yield* local(() => worker.dispatchFetch("https://register.local/"))
  const client = yield* local(() => response.json()).pipe(Effect.flatMap(read))
  const key = "client:" + client.clientId
  const kvStore = yield* local(() => worker.getKVNamespace("OAUTH_KV"))
  const record = yield* local(() => kvStore.get(key, "text"))

  if (record === null || Str.includes(record, Redacted.value(client.clientSecret))) {
    return yield* Effect.fail("invalid_client_record" as const)
  }

  const kv = yield* bulk([{ key, value: record }])
  const secret = yield* serialize(client)
  const exclusive = { flag: "wx", mode: 0o600 } as const

  yield* Effect.acquireUseRelease(
    fs.makeDirectory(directory, { mode: 0o700 }),
    () =>
      fs
        .writeFileString(path.join(directory, "kv.json"), kv, exclusive)
        .pipe(Effect.andThen(fs.writeFileString(path.join(directory, "client.json"), secret, exclusive))),
    (_, exit) =>
      Exit.isSuccess(exit) ? Effect.void : fs.remove(directory, { recursive: true }).pipe(Effect.orDie),
  )
}, Effect.scoped)

if (import.meta.main) {
  Effect.gen(function* () {
    const options = yield* Config.all({
      directory: Config.NonEmptyString("THROWBACK_OAUTH_DIRECTORY"),
      name: Config.NonEmptyString("THROWBACK_OAUTH_CLIENT_NAME"),
      redirect: Config.NonEmptyString("THROWBACK_OAUTH_REDIRECT_URI"),
    })

    const services = yield* Layer.build(NodeServices.layer)

    yield* Effect.provideContext(prepareClient(options), services)

    yield* Console.log(
      "Upload only kv.json to OAUTH_KV. Send client.json privately to the client and remove both files.",
    )
  }).pipe(
    Effect.scoped,
    Effect.tapCause(() =>
      Console.error(
        "Client setup failed. Check the client name, exact HTTPS callback and new output directory.",
      ),
    ),
    NodeRuntime.runMain({ disableErrorReporting: true }),
  )
}
