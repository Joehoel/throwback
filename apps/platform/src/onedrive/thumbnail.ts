import { Effect, Schema, Stream } from "effect"
import { Base64 } from "effect/encoding"
import { HttpClient, HttpClientResponse } from "effect/http"
import { HttpApiError } from "effect/http-api"

import { contentType, thumbnailLimit } from "../limits.ts"
import { api, thumbnailUrl } from "./endpoint.ts"
import { get } from "./graph.ts"

const supported = Schema.is(Schema.Literals(["image/jpeg", "image/png", "image/webp"]))
const medium = Schema.Struct({ medium: Schema.Struct({ url: Schema.String }) })
const unavailable = () => HttpApiError.ServiceUnavailable.make({})

const download = Effect.fn("OneDrive.download")(
  function* (url: URL) {
    const client = yield* HttpClient.HttpClient.pipe(Effect.map(HttpClient.withScope))
    const response = yield* client.get(url.href)

    if (response.status === 404) {
      return null
    }

    yield* HttpClientResponse.filterStatusOk(response)

    const type = contentType(response.headers["content-type"])

    if (!supported(type) || Number(response.headers["content-length"]) > thumbnailLimit) {
      return yield* unavailable()
    }

    const bytes = yield* response.stream.pipe(
      Stream.mapError(unavailable),
      Stream.limitBytes(thumbnailLimit, () => Stream.fail(unavailable())),
      Stream.mkUint8Array,
    )

    if (bytes.length === 0) {
      return yield* unavailable()
    }

    return "data:" + type + ";base64," + Base64.encode(bytes)
  },
  Effect.scoped,
  Effect.timeout("5 seconds"),
  Effect.mapError(unavailable),
)

export const thumbnail = Effect.fn("OneDrive.thumbnail")(
  function* (id: string) {
    const endpoint = new URL(api + "/items/" + id + "/thumbnails/0?$select=medium")
    const metadata = yield* get(endpoint, medium)
    const url = thumbnailUrl(metadata.medium.url)

    if (url === null) {
      return yield* unavailable()
    }

    return yield* download(url)
  },
  Effect.catchTag("NotFound", () => Effect.succeed(null)),
)
