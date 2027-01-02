import { expect } from "@effect/vitest"
import { prefix, publicApi } from "@throwback/protocol"
import { Effect } from "effect"
import { OpenApi } from "effect/http-api"

import { it, json } from "../api.fixture.ts"

it.live(
  "serves only the v1 contract and a self-contained Scalar reference without credentials",
  ({ request }) =>
    Effect.gen(function* () {
      const schema = yield* request(prefix + "/openapi.json")

      expect(schema.status).toBe(200)
      expect(schema.headers.get("Content-Type")).toContain("application/json")

      const body = yield* json(schema)

      expect(body).toEqual(OpenApi.fromApi(publicApi))

      const docs = yield* request(prefix + "/docs")

      expect(docs.status).toBe(200)
      expect(docs.headers.get("Content-Type")).toContain("text/html")
      expect(docs.headers.get("Content-Security-Policy")).toContain("connect-src 'self'")
      expect(docs.headers.get("Referrer-Policy")).toBe("no-referrer")

      const content = yield* Effect.promise(() => docs.text())

      expect(content).toContain("window.Scalar.createApiReference")
      expect(content).toContain("photos.correct")
      expect(content).toContain('credentials: "omit"')
      expect(content).not.toContain("<script src=")
    }),
)
