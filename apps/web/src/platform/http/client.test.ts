import { expect, layer } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import { FetchHttpClient } from "effect/http"
import { TestClock } from "effect/testing"

import { connect, connectHealth } from "./client.command.ts"

const baseUrl = "https://throwback.test"

const send = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const started = Promise.withResolvers<Request>()
    const headers = Promise.withResolvers<Response>()

    const fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      started.resolve(new Request(input, init))

      return headers.promise
    }

    const fiber = yield* effect.pipe(
      Effect.provideService(FetchHttpClient.Fetch, fetch as typeof globalThis.fetch),
      Effect.forkChild,
    )

    const request = yield* Effect.promise(() => started.promise)

    return { request, respond: headers.resolve, result: Fiber.join(fiber), signal: request.signal }
  })

layer(FetchHttpClient.layer)((it) => {
  it.effect("checks health without caching and rejects both failed and malformed responses", () =>
    Effect.gen(function* () {
      const check = yield* connectHealth(baseUrl)
      const valid = yield* send(check())

      expect(valid.request.url).toBe(baseUrl + "/api/health")
      expect(valid.request.cache).toBe("no-store")
      expect(valid.request.headers.has("content-type")).toBe(false)

      valid.respond(Response.json({ checkedAt: 1_700_000_000 }))

      const health = yield* valid.result

      expect(health).toEqual({ checkedAt: 1_700_000_000 })

      for (const response of [
        new Response(null, { status: 503 }),
        Response.json({ checkedAt: "wrong" }),
        new Response("{"),
      ]) {
        const failure = yield* send(check())

        failure.respond(response)

        const error = yield* Effect.flip(failure.result)

        expect(error).toBeUndefined()
      }
    }),
  )

  it.effect("cancels a stalled health response body after ten seconds", () =>
    Effect.gen(function* () {
      const health = yield* connectHealth(baseUrl)
      const check = yield* send(health())

      yield* TestClock.adjust("9 seconds")

      const reading = Promise.withResolvers<void>()

      check.respond(new Response(new ReadableStream({ pull: () => reading.resolve() }, { highWaterMark: 0 })))

      yield* Effect.promise(() => reading.promise)

      expect(check.signal.aborted).toBe(false)

      yield* TestClock.adjust("1 second")

      expect(check.signal.aborted).toBe(true)

      const error = yield* Effect.flip(check.result)

      expect(error).toBeUndefined()
    }),
  )

  it.effect("aborts session restoration after 15 seconds without response headers", () =>
    Effect.gen(function* () {
      const client = yield* connect({ baseUrl })
      const request = yield* send(client.authentication.session())

      yield* TestClock.adjust(14_999)

      expect(request.signal.aborted).toBe(false)

      yield* TestClock.adjust(1)

      expect(request.signal.aborted).toBe(true)

      const error = yield* Effect.flip(request.result)

      expect(error).toMatchObject({ reason: { _tag: "TransportError" } })
    }),
  )

  it.effect("shares one 45-second OneDrive deadline between headers and the response body", () =>
    Effect.gen(function* () {
      const client = yield* connect({ baseUrl, timeout: "45 seconds" })
      const request = yield* send(client.onedrive.status())

      yield* TestClock.adjust(30_000)

      const reading = Promise.withResolvers<void>()
      const body = new ReadableStream({ pull: () => reading.resolve() }, { highWaterMark: 0 })

      request.respond(new Response(body, { headers: { "Content-Type": "application/json" } }))

      yield* Effect.promise(() => reading.promise)

      yield* TestClock.adjust(14_999)

      expect(request.signal.aborted).toBe(false)

      yield* TestClock.adjust(1)

      expect(request.signal.aborted).toBe(true)

      const error = yield* Effect.flip(request.result)

      expect(error).toMatchObject({ reason: { _tag: "TransportError" } })
    }),
  )

  it.effect("gives a retry its own deadline and decodes a response that arrives just in time", () =>
    Effect.gen(function* () {
      const client = yield* connect({ baseUrl, timeout: "45 seconds" })
      const first = yield* send(client.onedrive.status())

      yield* TestClock.adjust(45_000)

      expect(first.signal.aborted).toBe(true)

      const timeout = yield* Effect.flip(first.result)

      expect(timeout).toMatchObject({ reason: { _tag: "TransportError" } })

      const retry = yield* send(client.onedrive.status())

      yield* TestClock.adjust(44_999)

      retry.respond(Response.json({ _tag: "Disconnected" }))

      const connection = yield* retry.result

      expect(connection).toEqual({ _tag: "Disconnected" })
    }),
  )
})
