import { ClientId } from "@throwback/entra/ids"
import { Config, ConfigProvider, Context, Effect, FileSystem, Path, Schema } from "effect"

import { clientKeys, type Clients, encodeProperties } from "./clients.ts"

const hint = Schema.optionalKey(ClientId)
const clientHints = Config.schema(Schema.Struct({ tv: hint }).pipe(Schema.encodeKeys(clientKeys)))

const make = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const file = path.join(directory, "throwback.local.properties")

    const load = fs.readFileString(file).pipe(
      Effect.flatMap((contents) => clientHints.parse(ConfigProvider.fromDotEnvContents(contents))),
      Effect.asSome,
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
    )

    const save = Effect.fn("LocalClients.save")(function* (clients: Clients) {
      const contents = encodeProperties(clients)
      const temp = yield* fs.makeTempFileScoped({ directory })

      yield* fs.writeFileString(temp, contents)

      yield* fs.rename(temp, file)

      return file
    }, Effect.scoped)

    return { load, reset: fs.remove(file, { force: true }), save }
  })

/** @stability unstable */
export class LocalClients extends Context.Service<LocalClients>()(
  "@throwback/tv-setup/local-clients/LocalClients",
  { make },
) {}
