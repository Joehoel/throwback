import * as Alchemist from "alchemy/Alchemist"
import { expect, it } from "@effect/vitest"
import { ConfigProvider, Effect, Exit, FileSystem, Option, Schema } from "effect"
import { Clients } from "../Clients.ts"
import { LocalClients } from "../LocalClients.ts"
import { guid } from "./graph.ts"

it.layer(Alchemist.layer(), { buildPerTest: true })("LocalClients", it => {
  it.effect("offers partial local IDs without importing ambient configuration", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const file = directory + "/throwback.local.properties"
      const local = yield* LocalClients.Service.pipe(Effect.provide(LocalClients.layer(directory)))
      yield* fs.writeFileString(file, "THROWBACK_TV_CLIENT_ID=" + guid(1))
      expect(yield* local.load).toEqual(Option.some({ tv: guid(1) }))
      yield* fs.writeFileString(file, "THROWBACK_TV_CLIENT_ID=" + guid(1) + "\nTHROWBACK_MCP_CLIENT_ID=")
      expect(yield* local.load).toEqual(Option.some({ tv: guid(1) }))
      yield* fs.writeFileString(file, "THROWBACK_TV_CLIENT_ID=broken")
      yield* Effect.flip(local.load)
    }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ THROWBACK_MCP_CLIENT_ID: guid(3) })))))

  it.effect("reads only the local file and keeps the previous pair on interrupted replacement", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const layer = LocalClients.layer(directory)
      const local = yield* LocalClients.Service.pipe(Effect.provide(layer))
      expect(yield* local.load).toEqual(Option.none())
      const tv = "ABCD0000-0000-0000-0000-000000000001"
      const pair = yield* Schema.decodeUnknownEffect(Clients)({ tv, mcp: guid(1) })
      yield* local.save(pair)
      const interrupted = yield* LocalClients.Service.pipe(
        Effect.flatMap(store => store.save({ tv: pair.mcp, mcp: pair.tv })),
        Effect.provide(layer, { local: true }),
        Effect.updateService(FileSystem.FileSystem, fs => ({ ...fs, rename: () => Effect.interrupt })),
        Effect.exit,
      )
      expect(Exit.hasInterrupts(interrupted)).toBe(true)
      expect(yield* fs.readDirectory(directory)).toEqual(["throwback.local.properties"])
      expect(yield* local.load).toEqual(Option.some({ tv: tv.toLowerCase(), mcp: guid(1) }))
      yield* local.reset
      expect(yield* local.load).toEqual(Option.none())
    }))
})
