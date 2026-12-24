import { Config, ConfigProvider, Context, Effect, FileSystem, Layer, Path, Schema } from "effect"

import { clientKeys, type Clients, encodeProperties } from "./Clients.ts"
import { ClientId } from "./entra/Ids.ts"

const hint = Schema.optionalKey(ClientId)
const ClientHints = Schema.Struct({ mcp: hint, tv: hint }).pipe(Schema.encodeKeys(clientKeys))

const make = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const file = path.join(directory, "throwback.local.properties")

    const load = fs.readFileString(file).pipe(
      Effect.flatMap((contents) =>
        Config.schema(ClientHints).parse(ConfigProvider.fromDotEnvContents(contents)),
      ),
      Effect.asSome,
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
    )

    const save = Effect.fn("LocalClients.save")(function* (clients: Clients) {
      const contents = yield* encodeProperties(clients)
      const temp = yield* fs.makeTempFileScoped({ directory })

      yield* fs.writeFileString(temp, contents)

      yield* fs.rename(temp, file)

      return file
    }, Effect.scoped)

    return { load, reset: fs.remove(file, { force: true }), save }
  })

class Service extends Context.Service<Service>()("throwback-infra/LocalClients/Service", { make }) {}

const layer = (directory: string) => Layer.effect(Service, Service.make(directory))

/** @stability unstable */
export const LocalClients = { layer, Service }
