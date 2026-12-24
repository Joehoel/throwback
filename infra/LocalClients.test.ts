import { expect, it } from "@effect/vitest"
import { layer as alchemistLayer } from "alchemy/Alchemist"
import { String as Str, Effect, Exit, FileSystem, Option, Schema } from "effect"

import { Clients } from "./Clients.ts"
import { LocalClients } from "./LocalClients.ts"
import { guid, settings } from "./test/graph.ts"

it.layer(alchemistLayer(), { buildPerTest: true })("LocalClients", (it) => {
  it.effect("offers partial local IDs without importing ambient configuration", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const file = directory + "/throwback.local.properties"
      const local = yield* LocalClients.Service.make(directory)

      yield* fs.writeFileString(file, "THROWBACK_TV_CLIENT_ID=" + guid(1))

      const partial = yield* local.load

      expect(partial).toEqual(Option.some({ tv: guid(1) }))

      yield* fs.writeFileString(file, "THROWBACK_TV_CLIENT_ID=" + guid(1) + "\nTHROWBACK_MCP_CLIENT_ID=")

      const empty = yield* local.load

      expect(empty).toEqual(Option.some({ tv: guid(1) }))

      yield* fs.writeFileString(file, "THROWBACK_TV_CLIENT_ID=broken")

      yield* Effect.flip(local.load)
    }).pipe(settings({ THROWBACK_MCP_CLIENT_ID: guid(3) })),
  )

  it.effect("reads only the local file and keeps the previous pair on interrupted replacement", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const local = yield* LocalClients.Service.make(directory)
      const before = yield* local.load

      expect(before).toEqual(Option.none())

      const tv = "ABCD0000-0000-0000-0000-000000000001"
      const pair = yield* Schema.decodeEffect(Clients)({ mcp: guid(1), tv })

      const saved = yield* local.save(pair)

      expect(saved).toBe(directory + "/throwback.local.properties")

      const interrupted = yield* LocalClients.Service.make(directory).pipe(
        Effect.flatMap((store) => store.save({ mcp: pair.tv, tv: pair.mcp })),
        Effect.updateService(FileSystem.FileSystem, (fs) => ({ ...fs, rename: () => Effect.interrupt })),
        Effect.exit,
      )

      expect(Exit.hasInterrupts(interrupted)).toBe(true)

      const files = yield* fs.readDirectory(directory)

      expect(files).toEqual(["throwback.local.properties"])

      const restored = yield* local.load

      expect(restored).toEqual(Option.some({ mcp: guid(1), tv: Str.toLowerCase(tv) }))

      yield* local.reset

      const after = yield* local.load

      expect(after).toEqual(Option.none())
    }),
  )
})
