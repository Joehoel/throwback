import { toRpcAsync } from "@alchemy.run/cloudflare/Workers/RpcAsync"
import type { D1Database, ExecutionContext, RateLimit, Service } from "@cloudflare/workers-types"
import { prefix } from "@throwback/protocol"
import { Context, Effect, Layer, Record, String as Str, HashSet } from "effect"
import { HttpIncomingMessage } from "effect/http"

import type LibrarySync from "../sync.run.ts"
import { handler, publicHandler } from "./api.ts"
import { database } from "./data/database.ts"
import { documentation } from "./http/reference.ts"
import { enforce, problem, publicResponse } from "./http/responses.ts"
import { TokenLimit } from "./http/security.ts"
import { failure } from "./library/boundary.ts"
import { StartSync } from "./library/runs.ts"
import { contentType, requestLimit } from "./limits.ts"
import { metadata, resourcePath } from "./oauth/resource.ts"
import { metadataPath, protocol, tokenPath } from "./oauth/server.ts"
import { oauth } from "./protocol/oauth.ts"
import { onedrive } from "./protocol/onedrive.ts"
import { authentication } from "./protocol/session.ts"
import { providers, type ProviderBindings } from "./providers.ts"

interface Bindings extends ProviderBindings {
  AUTH_LIMIT: RateLimit
  AUTH_ORIGIN: string
  DB: D1Database
  LIBRARY_LIMIT: RateLimit
  SYNC?: Service
}

const noStore = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }

const browsing = HashSet.fromIterable<string>([
  onedrive.endpoints.folders.path,
  onedrive.endpoints.preview.path,
  onedrive.endpoints.select.path,
])

export const serve = Effect.fn("Platform.serve")(function* (
  request: Request,
  bindings: Bindings,
  ctx?: ExecutionContext,
) {
  const { AUTH_LIMIT, AUTH_ORIGIN, DB, LIBRARY_LIMIT, SYNC } = bindings
  const { origin, pathname } = new URL(request.url)
  const library = Str.startsWith(pathname, "/api/library/") || HashSet.has(browsing, pathname)
  const versioned = pathname === prefix || Str.startsWith(pathname, prefix + "/")
  const authorization = pathname === oauth.endpoints.authorize.path
  const endpoint = pathname === metadataPath || pathname === tokenPath
  const resource = pathname === resourcePath
  const writing = !versioned && !endpoint && request.method !== "GET"

  if ((versioned || resource || endpoint || authorization) && origin !== AUTH_ORIGIN) {
    return new Response(null, { headers: noStore, status: 404 })
  }

  if (resource) {
    return metadata({ method: request.method, origin })
  }

  if (writing) {
    if (request.headers.get("Origin") !== AUTH_ORIGIN || origin !== AUTH_ORIGIN) {
      return new Response(null, { headers: noStore, status: 403 })
    }

    if (contentType(request.headers.get("Content-Type")) !== "application/json") {
      return new Response(null, { headers: noStore, status: 415 })
    }
  }

  const ip = request.headers.get("CF-Connecting-IP") ?? "local"

  if (
    library ||
    authorization ||
    pathname === tokenPath ||
    (writing && pathname !== authentication.endpoints.logout.path)
  ) {
    const limiter = library ? LIBRARY_LIMIT : AUTH_LIMIT

    const { success } = yield* Effect.promise(() => limiter.limit({ key: ip }))

    if (!success) {
      return new Response(null, { headers: { ...noStore, "Retry-After": "60" }, status: 429 })
    }
  }

  const context = Context.empty().pipe(
    Context.add(
      StartSync,
      SYNC === undefined
        ? null
        : (id) =>
            Effect.tryPromise({
              catch: () => failure("Unavailable"),
              try: () => toRpcAsync<LibrarySync>(SYNC).start(id),
            }),
    ),
    Context.add(HttpIncomingMessage.MaxBodySize, requestLimit),
    Context.add(TokenLimit, (id) => enforce(LIBRARY_LIMIT, "v1:token:" + id)),
  )

  const services = providers(bindings).pipe(Layer.provideMerge([database(DB), Layer.succeedContext(context)]))

  if (endpoint) {
    return yield* services.pipe(
      Layer.build,
      Effect.flatMap((context) => Effect.provideContext(protocol(request, ctx), context)),
      Effect.scoped,
    )
  }

  if (versioned) {
    return yield* enforce(LIBRARY_LIMIT, "v1:ip:" + ip).pipe(
      Effect.andThen(
        pathname === documentation.path ? documentation.serve(request) : publicHandler(services)(request),
      ),
      Effect.catch(problem),
      Effect.flatMap((response) =>
        publicResponse(response, { origin: AUTH_ORIGIN, supplied: request.headers.has("Authorization") }),
      ),
    )
  }

  const response = yield* handler(services)(request)

  const headers = new Headers(response.headers)

  const keepBody = response.ok || (authorization && response.status === 400)

  if (!keepBody) {
    headers.delete("Content-Length")

    headers.delete("Content-Type")
  }

  for (const [name, value] of Record.toEntries(noStore)) {
    headers.set(name, value)
  }

  return new Response(keepBody ? response.body : null, { headers, status: response.status })
})

export default {
  fetch: (request: Request, bindings: Bindings, ctx?: ExecutionContext) =>
    Effect.runPromise(serve(request, bindings, ctx)),
}
