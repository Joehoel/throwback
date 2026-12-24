import { Config, ConfigProvider, Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import type { PlatformError } from "effect/PlatformError"
import { ClientProperties, configuredClients, type Clients } from "./Clients.ts"

export interface Interface {
  readonly load: Effect.Effect<Option.Option<Clients>, PlatformError | Config.ConfigError>
  readonly save: (clients: Clients) => Effect.Effect<void, PlatformError | Schema.SchemaError>
  readonly reset: Effect.Effect<void, PlatformError>
}

export class Service extends Context.Service<Service, Interface>()("@throwback/LocalClients") {}

export const layer = (directory: string) => Layer.effect(Service, Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(directory, "throwback.local.properties")

  const load = Effect.gen(function* () {
    if (!(yield* fs.exists(file))) return Option.none()
    const provider = ConfigProvider.fromDotEnvContents(yield* fs.readFileString(file))
    return Option.some(yield* configuredClients.parse(provider))
  })

  const save = Effect.fn("LocalClients.save")(function* (clients: Clients) {
    const ids = yield* Schema.encodeEffect(ClientProperties)(clients)
    const contents = Object.entries(ids).map(([name, value]) => `${name}=${value}\n`).join("")
    const temp = yield* fs.makeTempFileScoped({ directory })
    yield* fs.writeFileString(temp, contents)
    yield* fs.rename(temp, file)
  }, Effect.scoped)

  return Service.of({ load, save, reset: fs.remove(file, { force: true }) })
}))

export * as LocalClients from "./LocalClients.ts"
