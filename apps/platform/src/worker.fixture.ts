import { Effect } from "effect"

import { workerManifest } from "./bundle.ts"
import { workerConfig } from "./data/database.fixture.ts"

export const platformBundle = Effect.fnUntraced(function* (entry = "/worker.ts") {
  return { ...workerConfig(), manifest: yield* workerManifest(entry) }
})
