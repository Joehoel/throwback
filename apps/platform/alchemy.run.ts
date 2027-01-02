import { RateLimit, Website, providers, state } from "@alchemy.run/cloudflare"
import { Namespace } from "@alchemy.run/cloudflare/KV"
import { AlchemyContext, localState, Stack } from "alchemy"
import { Effect, Layer } from "effect"

import { Database, domain, observability, sourceBindings } from "./resources.ts"
import { compatibility } from "./src/compatibility.ts"
import { authentication, library } from "./src/limits.ts"
import { resourcePath } from "./src/oauth/resource.ts"
import LibrarySync from "./sync.run.ts"

export default Stack(
  "Throwback",
  {
    providers: providers(),
    state: AlchemyContext.pipe(
      Effect.map(({ dev }) => (dev ? localState() : state({ workerName: "alchemy-state-store-throwback" }))),
      Layer.unwrap,
    ),
  },
  Effect.gen(function* () {
    const database = yield* Database
    const sync = yield* LibrarySync

    const site = yield* Website.Vite("Platform", {
      assets: {
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api/*", "/oauth/*", "/.well-known/oauth-authorization-server", resourcePath],
      },
      compatibility: { flags: compatibility.compatibilityFlags },
      dev: { port: 1337, strictPort: true },
      domain,
      env: {
        AUTH_LIMIT: RateLimit("AUTH_LIMIT", authentication),
        DB: database,
        LIBRARY_LIMIT: RateLimit("LIBRARY_LIMIT", library),
        OAUTH_KV: yield* Namespace("OAuth"),
        SYNC: sync,
        ...(yield* sourceBindings),
      },
      main: "../platform/src/worker.ts",
      memo: {
        include: ["**/!(*.test.ts)", "../../artwork/throwback*.svg"],
        lockfile: true,
      },
      observability,
      rootDir: "../web",
      workersDev: false,
    })

    return { url: site.url }
  }),
)
