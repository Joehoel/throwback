import { expect, it } from "@effect/vitest"
import { Context, Array as Arr, Effect, Record, Schema, Predicate, Option, pipe } from "effect"
import { HttpApi, OpenApi } from "effect/http-api"

import { publicApi } from "./api.ts"
import { PhotoQuery } from "./photos.ts"
import { RequiredScope } from "./security.ts"

it("limits v1 to supported library operations and requires bearer authentication on every route", () => {
  const spec = OpenApi.fromApi(publicApi)
  const actions: Array<readonly [string, unknown]> = []

  for (const [path, methods] of Record.toEntries(spec.paths)) {
    expect(path).toMatch(/^\/api\/v1\//)

    for (const method of ["get", "post", "patch", "delete"] as const) {
      const op = methods[method]

      if (op === undefined) {
        continue
      }

      const scopes = Predicate.hasProperty(op, "x-throwback-scopes") ? op["x-throwback-scopes"] : undefined

      expect(op.security).toEqual([{ personalToken: [] }, { oauth: scopes }])
      expect(op.responses["401"]?.content?.["application/problem+json"]).toBeDefined()

      actions.push([op.operationId, scopes])
    }
  }

  expect(Record.fromEntries(actions)).toEqual({
    "groups.change": ["library:read", "groups:write"],
    "groups.create": ["library:read", "groups:write"],
    "groups.get": ["library:read"],
    "groups.list": ["library:read"],
    "groups.remove": ["library:read", "groups:write"],
    "photos.correct": ["library:read", "metadata:write"],
    "photos.get": ["library:read"],
    "photos.list": ["library:read"],
    "photos.preview": ["library:read", "previews:read"],
    "sources.list": ["library:read"],
    "sources.sync": ["library:read", "sync:write"],
    "sources.syncStatus": ["library:read"],
  })

  expect(spec.components.securitySchemes.oauth).toMatchObject({
    flows: {
      authorizationCode: {
        authorizationUrl: "/oauth/authorize",
        scopes: {
          "groups:write": expect.any(String),
          "library:read": expect.any(String),
          "metadata:write": expect.any(String),
          "previews:read": expect.any(String),
          "sync:write": expect.any(String),
        },
        tokenUrl: "/oauth/token",
      },
    },
    type: "oauth2",
  })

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
})

it("keeps typed queries and bounded writes in the published schema", () => {
  const { components, openapi, paths, servers } = OpenApi.fromApi(publicApi)

  expect(openapi).toBe("3.1.0")
  expect(paths["/api/v1/sources/{id}/sync"].post?.responses[413]).toBeDefined()
  expect(paths["/api/v1/groups/{id}"].delete?.responses[413]).toBeDefined()
  expect(paths["/api/v1/groups/{id}"].delete?.responses[204].content).toBeUndefined()
  expect(servers).toEqual([{ url: "/" }])

  for (const resource of ["photos", "groups"]) {
    expect(paths["/api/v1/" + resource].get?.parameters).toContainEqual(
      expect.objectContaining({
        name: "limit",
        schema: expect.objectContaining({ default: 50, maximum: 100, minimum: 1, type: "integer" }),
      }),
    )
  }

  expect(paths["/api/v1/photos"].get?.parameters).toContainEqual(
    expect.objectContaining({ name: "needsReview", schema: expect.objectContaining({ type: "boolean" }) }),
  )

  expect(paths["/api/v1/photos/{id}/preview"].get?.parameters).toMatchObject([
    { name: "id", schema: { pattern: "^[a-f0-9]{32}$" } },
    { name: "revision", required: true, schema: { exclusiveMinimum: 0, type: "integer" } },
  ])

  expect(components.schemas.ChangeGroup).toMatchObject({ additionalProperties: false, minProperties: 2 })

  expect(components.schemas.CreateGroup).toMatchObject({
    properties: { photoIds: { maxItems: 1000, minItems: 1, uniqueItems: true } },
  })

  expect(components.schemas.CorrectPhoto).toMatchObject({ additionalProperties: false })
  expect(components.schemas.Location).toMatchObject({ additionalProperties: false })

  expect(components.schemas.Source).toMatchObject({
    properties: { lastSync: { anyOf: [{ additionalProperties: true }, { type: "null" }] } },
  })

  expect(components.schemas.BadRequestProblemEncoded).toMatchObject({
    properties: { errors: { items: { additionalProperties: true } } },
  })

  for (const name of [
    "Photo",
    "PhotoDetails",
    "Photos",
    "Group",
    "GroupDetails",
    "Groups",
    "Preview",
    "Metadata",
    "Source",
    "SyncRun",
  ]) {
    expect(components.schemas[name]).not.toHaveProperty("additionalProperties", false)
  }
})

const example = (value: unknown) => (Predicate.hasProperty(value, "example") ? value.example : undefined)

it("checks each published example against the matching Effect contract", () => {
  const spec = OpenApi.fromApi(publicApi)

  const operations = pipe(
    Record.values(spec.paths),
    Arr.flatMap((entry) => [entry.get, entry.post, entry.patch, entry.delete]),
    Arr.filter(Predicate.isNotUndefined),
  )

  HttpApi.reflect(publicApi, {
    onEndpoint: ({ endpoint, group, successes }) => {
      const key = group.identifier + "." + endpoint.identifier

      const op = Arr.findFirst(operations, (operation) => operation.operationId === key).pipe(
        Option.getOrThrow,
      )

      expect(op.summary).toBeTruthy()
      expect(op.description).toBeTruthy()
      expect(op.responses[401].headers).toHaveProperty("WWW-Authenticate")
      expect(op.responses[403].headers).toHaveProperty("WWW-Authenticate")
      expect(op.responses[429].headers).toHaveProperty("Retry-After")
      expect(op.responses[503].headers).toHaveProperty("Retry-After")

      for (const [mime, body] of endpoint.payload) {
        const input = example(op.requestBody?.content[mime])

        expect(Schema.is(body.schemas[0])(input), key).toBe(true)
      }

      for (const [status, [schema]] of successes) {
        const response = op.responses[status]

        const output = example(response.content?.["application/json"])

        expect(Schema.is(schema)(output), key).toBe(true)
      }
    },
    onGroup: () => undefined,
  })
})
