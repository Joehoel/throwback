import { expect, it } from "@effect/vitest"
import { Context, Array as Arr, Effect, Order, Record, Schema } from "effect"
import { HttpApi, OpenApi } from "effect/http-api"

import { publicApi } from "./api.ts"
import { PhotoQuery } from "./photos.ts"
import { RequiredScope } from "./security.ts"

it("limits v1 to supported library operations and requires bearer authentication on every route", () => {
  const spec = OpenApi.fromApi(publicApi)
  const actions: Array<string> = []

  for (const [path, methods] of Record.toEntries(spec.paths)) {
    expect(path).toMatch(/^\/api\/v1\//)

    for (const method of ["get", "post", "patch", "delete"] as const) {
      const op = methods[method]

      if (op === undefined) {
        continue
      }

      expect(op.security).toEqual([{ personalToken: [] }])
      expect(op.responses["401"]?.content?.["application/problem+json"]).toBeDefined()

      actions.push(op.operationId)
    }
  }

  expect(Arr.sort(actions, Order.String)).toEqual([
    "groups.change",
    "groups.create",
    "groups.get",
    "groups.list",
    "groups.remove",
    "photos.correct",
    "photos.get",
    "photos.list",
    "photos.preview",
    "sources.list",
    "sources.sync",
    "sources.syncStatus",
  ])

  expect(spec.components.securitySchemes.personalToken).toMatchObject({ scheme: "Bearer", type: "http" })
})

it.effect("keeps credentials and provider state out of the public schema", () =>
  Effect.gen(function* () {
    const encoded = yield* publicApi.pipe(
      OpenApi.fromApi,
      Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown)),
    )

    expect(encoded).not.toMatch(/checkpoint|syncStep|remoteId|accountId|connectionId|passkey|onedrive/i)
  }),
)

it("accepts bounded pages and valid inclusive-exclusive photo ranges", () => {
  const valid = Schema.is(PhotoQuery)

  expect(valid({ before: "2024-09-01", from: "2024-08-01", limit: 100 })).toBe(true)
  expect(valid({ before: "2024-09-01", from: "2024-09-01" })).toBe(false)
  expect(valid({ from: "2024-02-31" })).toBe(false)
  expect(valid({ limit: 101 })).toBe(false)
})

it("rejects unknown client fields and declares the required permission on every operation", () => {
  expect(Context.getOrUndefined(publicApi.annotations, HttpApi.QueryParseOptions)).toMatchObject({
    onExcessProperty: "error",
  })

  expect(Context.getOrUndefined(publicApi.annotations, HttpApi.PayloadParseOptions)).toMatchObject({
    onExcessProperty: "error",
  })

  HttpApi.reflect(publicApi, {
    onEndpoint: ({ endpoint }) => {
      expect(Context.getOption(endpoint.annotations, RequiredScope)._tag).toBe("Some")
    },
    onGroup: () => undefined,
  })

  const spec = OpenApi.fromApi(publicApi)

  expect(spec.paths["/api/v1/photos/{id}/preview"].get).toMatchObject({
    "x-throwback-scopes": ["library:read", "previews:read"],
  })
})
