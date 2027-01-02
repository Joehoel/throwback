import { api } from "@throwback/platform/contract"
import { type Duration, Effect, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpMethod } from "effect/http"
import { HttpApiClient, HttpApiClientError } from "effect/http-api"

const json = HttpClient.mapRequest((request) => {
  if (HttpMethod.hasBody(request.method)) {
    return HttpClientRequest.setHeader(request, "Content-Type", "application/json")
  }

  return request
})

export const connect = (options: { baseUrl?: string; timeout?: Duration.Input } = {}) =>
  Effect.suspend(() =>
    HttpApiClient.make(api, {
      baseUrl: options.baseUrl ?? window.location.origin,
      transformClient: (client) =>
        client.pipe(
          json,
          HttpClient.tap((response) => response.arrayBuffer),
          HttpClient.timeout(options.timeout ?? "15 seconds"),
        ),
    }),
  )

export type Client = Effect.Success<ReturnType<typeof connect>>

export const connectHealth = (baseUrl?: string) =>
  Effect.map(
    connect({ baseUrl, timeout: "10 seconds" }),
    (client) => () =>
      client.system.health().pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { cache: "no-store" }),
        Effect.mapError(() => undefined),
      ),
  )

const isClientError = Schema.is(HttpApiClientError.HttpApiClientError)

export const isRateLimited = (error: unknown) => isClientError(error) && error.status === 429
