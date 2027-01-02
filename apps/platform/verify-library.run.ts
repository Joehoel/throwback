import { runMain } from "@effect/platform-bun/BunRuntime"
import { publicApi } from "@throwback/protocol"
import { Day } from "@throwback/protocol/metadata"
import type { PhotoQuery } from "@throwback/protocol/photos"
import { Source } from "@throwback/protocol/sources"
import {
  Array as Arr,
  Config,
  Console,
  Effect,
  Equal,
  flow,
  HashSet,
  Option,
  Predicate,
  type Redacted,
  Schedule,
  Schema,
  Stream,
} from "effect"
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http"
import { HttpApiClient } from "effect/http-api"

interface Options {
  readonly before: string
  readonly from: string
  readonly origin: URL
  readonly token: Redacted.Redacted<string>
}

const sameSources = Schema.toEquivalence(Schema.Array(Source))

const failed = (action: string) =>
  Effect.mapError((error: unknown) => {
    const response = HttpClientError.isHttpClientError(error) ? error.response : error

    return Predicate.hasProperty(response, "status") && Predicate.isNumber(response.status)
      ? action + " failed (HTTP " + response.status + ")"
      : action + " failed"
  })

export const verifyLibrary = Effect.fn("Verify.library")(function* ({
  before,
  from,
  origin,
  token,
}: Options) {
  if (origin.protocol !== "https:" || origin.href !== origin.origin + "/" || from >= before) {
    return yield* Effect.fail("Invalid origin or date range")
  }

  const client = yield* HttpApiClient.make(publicApi, {
    baseUrl: origin.origin,
    transformClient: flow(
      HttpClient.mapRequest(HttpClientRequest.bearerToken(token)),
      HttpClient.timeout("30 seconds"),
      HttpClient.retryTransient({
        retryOn: "response-only",
        schedule: Schedule.spaced("1 second").pipe(
          Schedule.while(
            ({ input }: Schedule.InputMetadata<HttpClientResponse.HttpClientResponse>) =>
              input.status === 429,
          ),
          Schedule.while(HttpClient.retryAfterAtMost("2 minutes")),
        ),
        times: 1,
      }),
    ),
  })

  const listSources = client.sources.list().pipe(failed("Listing sources"))
  const sources = yield* listSources

  if (Arr.some(sources, (s) => s.syncing)) {
    return yield* Effect.fail("Sync in progress")
  }

  const count = Arr.reduce(sources, 0, (sum, s) => sum + (s.lastSync?.photos ?? 0))

  const scan = Effect.fn("Verify.pages")(function* (filtered: boolean) {
    const query: typeof PhotoQuery.Type = filtered ? { before, from, limit: 100 } : { limit: 100 }
    const samples: Array<{ id: string; revision: number }> = []
    let ids = HashSet.empty<string>()
    let selection = HashSet.empty<string>()
    let pages = 0

    const list = Effect.fnUntraced(function* (query: typeof PhotoQuery.Type) {
      const { next, photos } = yield* client.photos.list({ query }).pipe(failed("Listing photos"))

      if (photos.length > 100 || (next !== null && photos.length === 0)) {
        return yield* Effect.fail("Invalid page")
      }

      pages++

      return [photos, Option.map(Option.fromNullishOr(next), (after) => ({ ...query, after }))] as const
    })

    yield* Stream.paginate(query, list).pipe(
      Stream.runForEach(({ capturedAt, id, revision }) => {
        if (HashSet.has(ids, id)) {
          return Effect.fail("Duplicate photo")
        }

        if (HashSet.size(ids) >= count) {
          return Effect.fail("More photos than reported by sources")
        }

        ids = HashSet.add(ids, id)

        if (capturedAt !== null && capturedAt >= from && capturedAt < before) {
          if (!filtered) {
            selection = HashSet.add(selection, id)
          } else if (samples.length < 3) {
            samples.push({ id, revision })
          }
        } else if (filtered) {
          return Effect.fail("Out-of-range photo")
        }

        return Effect.void
      }),
    )

    return { ids, pages, samples, selection }
  })

  const all = yield* scan(false)
  const filtered = yield* scan(true)

  if (HashSet.size(all.ids) !== count || !Equal.equals(all.selection, filtered.ids)) {
    return yield* Effect.fail("Counts or filtered IDs do not agree")
  }

  const images = yield* Effect.forEach(
    filtered.samples,
    Effect.fnUntraced(function* ({ id, revision }) {
      const params = { id }
      const details = yield* client.photos.get({ params }).pipe(failed("Reading photo details"))

      if (details.id !== id || details.revision !== revision) {
        return yield* Effect.fail("Photo changed")
      }

      const { image } = yield* client.photos
        .preview({ params, query: { revision } })
        .pipe(failed("Reading a preview"))

      return image !== null
    }),
    { concurrency: 1 },
  )

  const previews = Arr.filter(images, Boolean).length

  if (previews === 0) {
    return yield* Effect.fail("No preview available in this date range")
  }

  const current = yield* listSources

  if (!sameSources(sources, current)) {
    return yield* Effect.fail("Sources changed during verification")
  }

  return {
    filteredPages: filtered.pages,
    matched: HashSet.size(filtered.ids),
    pages: all.pages,
    photos: count,
    previews,
  }
})

if (import.meta.main) {
  Config.all({
    before: Config.schema(Day, "THROWBACK_BEFORE"),
    from: Config.schema(Day, "THROWBACK_FROM"),
    origin: Config.URL("THROWBACK_ORIGIN"),
    token: Config.Redacted("THROWBACK_TOKEN"),
  }).pipe(
    Effect.mapError(() => "Check THROWBACK_ORIGIN, THROWBACK_TOKEN, THROWBACK_FROM and THROWBACK_BEFORE."),
    Effect.flatMap(verifyLibrary),
    Effect.timeoutOrElse({ duration: "10 minutes", orElse: () => Effect.fail("Verification timed out") }),
    Effect.provideService(FetchHttpClient.RequestInit, {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    }),
    Effect.tap((counts) => Console.log(counts)),
    Effect.tapError((reason) => Console.error("Library verification failed. " + reason)),
    Effect.provide(FetchHttpClient.layer),
    runMain({ disableErrorReporting: true }),
  )
}
