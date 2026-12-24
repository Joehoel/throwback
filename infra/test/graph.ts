import * as Graph from "@distilled.cloud/microsoft/Credentials"
import * as Alchemist from "alchemy/Alchemist"
import { Effect, Redacted } from "effect"
import { FetchHttpClient } from "effect/http"

export const credentials = Graph.fromBearerToken({ bearerToken: Redacted.make("test-only") })
export const guid = (n: number) => "10000000-0000-4000-8000-" + n.toString().padStart(12, "0")

export type Handler = (method: string, path: string, body: Record<string, unknown>, request: Request) => Response

export const http = (respond: (request: Request) => Response | Promise<Response>) =>
  Effect.provideService(FetchHttpClient.Fetch, (async (input, init) => respond(new Request(input, init))) as typeof fetch)

export const withGraph = (handler: Handler, github?: Handler) => <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(
    http(async request => {
      const url = new URL(request.url)
      const body = request.body ? await request.json() : {}
      if (github && url.origin === "https://api.github.com") {
        return github(request.method, decodeURIComponent(url.pathname), body, request)
      }
      if (url.origin !== "https://graph.microsoft.com") throw new Error("Unexpected host")
      return handler(request.method, decodeURIComponent(url.pathname.slice("/v1.0".length)), body, request)
    }),
    Effect.provide(Alchemist.layer()),
    Effect.scoped,
  )

export const missing = () => Response.json({ error: { code: "Request_ResourceNotFound", message: "missing" } }, { status: 404 })
export const ok = () => new Response(null, { status: 204 })
