import { fromBearerToken } from "@distilled.cloud/microsoft/Credentials"
import { layer as alchemistLayer } from "alchemy/Alchemist"
import {
  Clock,
  ConfigProvider,
  type Duration,
  Effect,
  Latch,
  Layer,
  Redacted,
  Schema,
  String,
  Struct,
} from "effect"
import { FetchHttpClient } from "effect/http"

export const credentials = fromBearerToken({ bearerToken: Redacted.make("test-only") })
export const guid = (n: number) => "10000000-0000-4000-8000-" + String.padStart(n.toString(), 12, "0")

export const settings = (vars: Record<string, string>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(vars))

export type Body = Readonly<Record<string, Schema.Json>>

export type Handler = (method: string, path: string, body: Body, request: Request) => Response

export const http = (respond: (request: Request) => Response | Promise<Response>) =>
  Effect.provideService(FetchHttpClient.Fetch, ((input, init) =>
    Promise.resolve(respond(new Request(input, init)))) as typeof fetch)

type Routes = { github: Handler; graph: Handler }

const runtime = Layer.merge(alchemistLayer(), credentials)

export const forkUntilRetry = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const ready = yield* Latch.make()

    const fiber = yield* program.pipe(
      Effect.updateService(Clock.Clock, (clock) =>
        Struct.evolve(clock, {
          sleep: (sleep) => (duration: Duration.Duration) => Effect.andThen(ready.open, sleep(duration)),
        }),
      ),
      Effect.onExit(() => ready.open),
      Effect.forkChild,
    )

    yield* ready.await

    return fiber
  })

/** @stability unstable */
export const withGraph =
  (routes: Handler | Routes) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const context = yield* Layer.build(runtime)
      const { github, graph } = typeof routes === "function" ? { github: undefined, graph: routes } : routes

      return yield* program.pipe(
        http((request) => {
          const url = new URL(request.url)

          const send = (body: unknown) => {
            if (!Schema.is(Schema.JsonObject)(body)) {
              throw new Error("Expected a JSON request object")
            }

            if (github !== undefined && url.origin === "https://api.github.com") {
              return github(request.method, decodeURIComponent(url.pathname), body, request)
            }

            if (url.origin !== "https://graph.microsoft.com") {
              throw new Error("Unexpected host")
            }

            const path = String.slice(url.pathname, "/v1.0".length)

            return graph(request.method, decodeURIComponent(path), body, request)
          }

          return request.body === null ? send({}) : request.json().then(send)
        }),
        Effect.provideContext(context),
      )
    }).pipe(Effect.scoped)

export const missing = () =>
  Response.json({ error: { code: "Request_ResourceNotFound", message: "missing" } }, { status: 404 })

export const ok = () => new Response(null, { status: 204 })
