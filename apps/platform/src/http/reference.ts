import { prefix, publicApi } from "@throwback/protocol"
import { Effect, Function } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiScalar } from "effect/http-api"

const path = `${prefix}/docs` as const

const reference = HttpApiScalar.layer(publicApi, {
  path,
  scalar: {
    agent: { disabled: true },
    authentication: { preferredSecurityScheme: "personalToken" },
    customFetch:
      '(input, init) => fetch(input, { ...init, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" })',
    favicon: "/favicon.svg",
    showOperationId: true,
    withDefaultFonts: false,
  },
})

const docs = Function.memoize((routes: typeof reference) =>
  HttpRouter.toWebHandler(routes, { disableLogger: true }),
)

export const documentation = {
  path,
  serve: (request: Request) => Effect.promise(() => docs(reference).handler(request)),
}
