import { expect, it } from "@effect/vitest"
import { Duration, Effect, Fiber, Layer, Unify } from "effect"
import { FetchHttpClient } from "effect/http"
import { TestClock } from "effect/testing"

import { origin } from "../api.fixture.ts"
import { Origin } from "../auth/policy.ts"
import { configuration, OneDrive } from "./config.ts"
import { bindings, microsoft } from "./drive.fixture.ts"
import { withGraph } from "./graph.ts"
import { personalDrive } from "./items.ts"
import { exchange } from "./oauth.ts"
import { thumbnail } from "./thumbnail.ts"

const cases = [
  { operation: personalDrive.pipe(withGraph("example")), path: "", seconds: 8, title: "Graph metadata" },
  {
    operation: thumbnail("image-1").pipe(withGraph("example")),
    path: "/preview",
    seconds: 5,
    title: "the thumbnail stream",
  },
  {
    operation: exchange({ refresh: "example" }),
    path: "/consumers/oauth2/v2.0/token",
    seconds: 10,
    title: "the OAuth exchange",
  },
]

for (const { operation, path, seconds, title } of cases) {
  it.effect("aborts " + title + " if the body stalls after the headers", () =>
    Effect.gen(function* () {
      const { responders, transport } = microsoft()
      const reading = Promise.withResolvers<AbortSignal>()

      responders.set(path, (request) => {
        const body = new ReadableStream<Uint8Array>(
          { pull: () => reading.resolve(request.signal) },
          { highWaterMark: 0 },
        )

        return new Response(body, {
          headers: { "Content-Type": path === "/preview" ? "image/jpeg" : "application/json" },
        })
      })

      const services = Layer.mergeAll(
        FetchHttpClient.layer,
        Layer.succeed(OneDrive, configuration(bindings)),
        Layer.succeed(Origin, origin),
        Layer.succeed(FetchHttpClient.Fetch, transport as typeof fetch),
      )

      const context = yield* Layer.build(services)
      const fiber = yield* Unify.unify(operation).pipe(Effect.provideContext(context), Effect.forkChild)
      const signal = yield* Effect.promise(() => reading.promise)

      yield* TestClock.adjust(Duration.toMillis(Duration.seconds(seconds)) - 1)

      expect(signal.aborted).toBe(false)

      yield* TestClock.adjust(1)

      const failure = yield* fiber.pipe(Fiber.join, Effect.flip)

      expect(failure._tag).toBe("ServiceUnavailable")
      expect(signal.aborted).toBe(true)
    }),
  )
}
