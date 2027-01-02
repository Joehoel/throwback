import { expect, it } from "@effect/vitest"
import { guid, missing, withGraph, type Body } from "@throwback/entra/testing"
import { Effect, Option } from "effect"

import { configureWeb } from "./onedrive.run.ts"

it.effect("only provisions the read-only, confidential web app and recovers it without new writes", () => {
  const writes: Array<Body> = []
  const identity = { appId: guid(1), objectId: guid(2) }

  return Effect.gen(function* () {
    yield* configureWeb("throwback.dev", false)

    expect(writes).toEqual([])

    const configured = yield* configureWeb("throwback.dev", true)

    expect(Option.getOrThrow(configured)).toEqual(identity)

    yield* configureWeb("throwback.dev", true)

    expect(writes).toEqual([
      {
        api: { requestedAccessTokenVersion: 2 },
        displayName: "Throwback Web",
        isFallbackPublicClient: false,
        requiredResourceAccess: [
          {
            resourceAccess: [{ id: "10465720-29dd-4523-a11a-6a75c743c9d9", type: "Scope" }],
            resourceAppId: "00000003-0000-0000-c000-000000000000",
          },
        ],
        signInAudience: "PersonalMicrosoftAccount",
        tags: ["throwback-web-throwback-dev"],
        web: { redirectUris: ["https://throwback.dev/api/onedrive/callback"] },
      },
    ])
  }).pipe(
    withGraph((method, path, body) => {
      expect(path).toBe("/applications(uniqueName='throwback-web-throwback-dev')")

      if (method === "PATCH") {
        writes.push(body)
      }

      return writes.length > 0
        ? Response.json({ ...writes[0], appId: identity.appId, id: identity.objectId })
        : missing()
    }),
  )
})

it.effect("refuses other callbacks, implicit grants and public clients", () =>
  Effect.gen(function* () {
    for (const extra of [
      { web: { redirectUris: ["https://example.com/callback"] } },
      { web: { implicitGrantSettings: { enableIdTokenIssuance: true } } },
      { publicClient: { redirectUris: ["http://localhost/callback"] } },
      { spa: { redirectUris: ["https://throwback.dev/callback"] } },
    ]) {
      const failure = yield* configureWeb("throwback.dev", true).pipe(
        Effect.flip,
        withGraph((method) => {
          expect(method).toBe("GET")

          return Response.json({
            ...extra,
            appId: guid(1),
            id: guid(2),
            signInAudience: "PersonalMicrosoftAccount",
            tags: ["throwback-web-throwback-dev"],
          })
        }),
      )

      expect(failure.message).toContain("redirect")
    }
  }),
)
