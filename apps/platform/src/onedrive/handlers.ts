import { Effect } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { generateRandomState } from "oauth4webapi"

import { isToken } from "../auth/crypto.ts"
import { Origin } from "../auth/policy.ts"
import { api } from "../contract.ts"
import type { Connection } from "../protocol/onedrive.ts"
import { claim } from "../sources/flow.ts"
import { find, connectionsFor } from "../sources/links.ts"
import { sourceSession } from "../sources/session.ts"
import { OneDrive } from "./config.ts"
import { withGraph } from "./graph.ts"
import { personalDrive } from "./items.ts"
import { browse, choose, preview, selectedFolder } from "./library.ts"
import { begin, encrypt, exchange } from "./oauth.ts"

const signedIn = sourceSession("onedrive")

const status = Effect.gen(function* () {
  const session = yield* signedIn
  const link = yield* find(session)

  if (link !== null) {
    return { _tag: "Linked", folder: selectedFolder(link) } satisfies typeof Connection.Type
  }

  if ((yield* OneDrive) === null) {
    return { _tag: "Disabled" } as const
  }

  return { _tag: "Disconnected" } as const
})

const redirect = (result: "cancelled" | "failed" | "linked" | "different") =>
  HttpServerResponse.redirect("/account/onedrive?result=" + result, {
    headers: { "Referrer-Policy": "no-referrer" },
  })

const authorize = Effect.fn("OneDrive.authorize")(
  function* (url: string) {
    const session = yield* signedIn
    const origin = yield* Origin
    const params = new URL(url, origin).searchParams
    const state = params.get("state")

    if (!isToken(state) || params.getAll("state").length !== 1) {
      return yield* HttpApiError.Forbidden.make({})
    }

    const { finish, verifier } = yield* claim(session, state)

    if (params.get("error") === "access_denied") {
      return redirect("cancelled")
    }

    if (params.has("error") || params.getAll("code").length !== 1) {
      return redirect("failed")
    }

    const { expiresAt, token } = yield* exchange({ params, state, verifier })
    const { driveId, source } = yield* personalDrive.pipe(withGraph(token.access))

    const identity = {
      accountId: session.accountId,
      externalId: driveId,
      id: generateRandomState(),
      provider: session.provider,
    }

    const credentials = yield* encrypt(identity)(token)

    yield* finish({
      ...identity,
      collectionId: source?.id ?? null,
      collectionName: source?.name ?? null,
      credentials,
      expiresAt,
    })

    return redirect("linked")
  },
  Effect.scoped,
  Effect.catchTag("Conflict", () => Effect.succeed(redirect("different"))),
  Effect.orElseSucceed(() => redirect("failed")),
)

export const driveHandlers = HttpApiBuilder.group(api, "onedrive", (routes) =>
  routes
    .handle("status", () => status)
    .handle("connect", () => Effect.flatMap(signedIn, begin))
    .handleRaw("callback", ({ request }) => authorize(request.url))
    .handle("folders", ({ payload }) => Effect.flatMap(signedIn, browse(payload)))
    .handle("select", ({ payload }) => Effect.flatMap(signedIn, choose(payload.id)))
    .handle("preview", ({ payload }) => Effect.flatMap(signedIn, preview(payload)))
    .handle("disconnect", () =>
      signedIn.pipe(
        Effect.flatMap(connectionsFor),
        Effect.flatMap(({ unlink }) => unlink),
      ),
    ),
)
