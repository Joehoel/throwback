import {
  Array as Arr,
  Clock,
  Context,
  Duration,
  Effect,
  Redacted,
  Result,
  Schema,
  Struct,
  flow,
} from "effect"
import { Headers, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { HttpApiError } from "effect/http-api"

import { countRequest } from "../library/budget.ts"
import { load, type Link } from "../sources/links.ts"
import type { SourceAccount } from "../sources/session.ts"
import { isGraphUrl } from "./endpoint.ts"
import { access } from "./oauth.ts"

class Graph extends Context.Service<Graph, HttpClient.HttpClient>()("@throwback/platform/onedrive/graph") {}

export const withGraph = (token: string) =>
  Effect.provideServiceEffect(
    Graph,
    HttpClient.HttpClient.pipe(
      Effect.map(
        HttpClient.mapRequest(
          flow(HttpClientRequest.acceptJson, HttpClientRequest.bearerToken(Redacted.make(token))),
        ),
      ),
    ),
  )

const details = (link: Link) =>
  Struct.pick(link, ["accountId", "id", "externalId", "collectionId", "collectionName"])

export class CurrentDrive extends Context.Service<CurrentDrive, ReturnType<typeof details>>()(
  "@throwback/platform/onedrive/graph/CurrentDrive",
) {}

class Throttled extends Schema.TaggedError<Throttled, { readonly brand: unique symbol }>()("Throttled", {
  retryAfterSeconds: Schema.Natural,
}) {}

export type RemoteFailure =
  | Throttled
  | HttpApiError.Forbidden
  | HttpApiError.ServiceUnavailable
  | HttpApiError.Conflict
  | HttpApiError.NotFound

export const authenticated = Effect.fn("OneDrive.authenticated")(function* <A, R>(
  session: SourceAccount,
  operation: Effect.Effect<A, RemoteFailure, R>,
) {
  const link = yield* load(session)
  const token = yield* access(session, link, false)

  const run = (bearer: string) =>
    operation.pipe(Effect.provideService(CurrentDrive, details(link)), withGraph(bearer))

  return yield* run(token).pipe(
    Effect.catchTag("Forbidden", () => access(session, link, true).pipe(Effect.flatMap(run))),
  )
})

const invalid = () => HttpApiError.ServiceUnavailable.make({})

export const forBrowser = <A, R>(request: Effect.Effect<A, RemoteFailure, R>) =>
  request.pipe(Effect.catchTag("Throttled", () => invalid()))

type Mode = "single" | "continuation" | "delta"

const request = Effect.fn("OneDrive.request")(function* (url: URL, mode: Mode) {
  if (!isGraphUrl(url)) {
    return yield* invalid()
  }

  const client = yield* Graph.pipe(Effect.map(HttpClient.withScope))

  yield* countRequest

  const response = yield* client.get(url.href).pipe(Effect.mapError(invalid))

  if (response.status === 429 || response.status === 503) {
    const header = Headers.parseRetryAfter(response.headers["retry-after"] ?? "")

    if (Result.isSuccess(header)) {
      const now = yield* Clock.currentTimeMillis
      const delay = Headers.retryAfterDelay(header.success, now)
      const seconds = Math.ceil(Duration.toSeconds(delay))

      return yield* Throttled.make({ retryAfterSeconds: Math.min(seconds, Number.MAX_SAFE_INTEGER) })
    }
  }

  if (response.status === 401 || response.status === 403) {
    return yield* HttpApiError.Forbidden.make({})
  }

  if (response.status === 404) {
    return yield* HttpApiError.NotFound.make({})
  }

  if (
    (mode === "continuation" && response.status === 410) ||
    (mode === "delta" && Arr.contains([400, 405, 410, 501], response.status))
  ) {
    return yield* HttpApiError.Conflict.make({})
  }

  return yield* HttpClientResponse.filterStatusOk(response).pipe(Effect.mapError(invalid))
})

export const get = Effect.fn("OneDrive.get")(function* <S extends Schema.Decoder<unknown>>(
  url: URL,
  decoder: S,
  mode: Mode = "single",
) {
  return yield* request(url, mode).pipe(
    Effect.flatMap((response) =>
      HttpClientResponse.schemaBodyJson(decoder)(response).pipe(Effect.mapError(invalid)),
    ),
    Effect.scoped,
    Effect.timeoutOrElse({ duration: "8 seconds", orElse: () => Effect.fail(invalid()) }),
  )
})
