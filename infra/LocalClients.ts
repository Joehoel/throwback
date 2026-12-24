import { Config, ConfigProvider, Context, Effect, FileSystem, Layer, Path, Schema } from "effect"
import { ClientHints, ClientProperties, type Clients } from "./Clients.ts"

const make = (directory: string) => Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(directory, "throwback.local.properties")

  const load = fs.readFileString(file).pipe(
    Effect.flatMap(contents => Config.schema(ClientHints).parse(ConfigProvider.fromDotEnvContents(contents))),
    Effect.asSome,
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
  )

  const save = Effect.fn("LocalClients.save")(function* (clients: Clients) {
    const ids = yield* Schema.encodeEffect(ClientProperties)(clients)
    const contents = Object.entries(ids).map(([name, value]) => `${name}=${value}\n`).join("")
    const temp = yield* fs.makeTempFileScoped({ directory })
    yield* fs.writeFileString(temp, contents)
    yield* fs.rename(temp, file)
  }, Effect.scoped)

  return { load, save, reset: fs.remove(file, { force: true }) }
})

export class Service extends Context.Service<Service>()("@throwback/LocalClients", { make }) {}
export const layer = (directory: string) => Layer.effect(Service, Service.make(directory))

export * as LocalClients from "./LocalClients.ts"
