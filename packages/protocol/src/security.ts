import { Context, type Redacted, Schema } from "effect"
import { HttpApiMiddleware, HttpApiSecurity } from "effect/http-api"

import { errors } from "./errors.ts"

export const Scope = Schema.Literals([
  "library:read",
  "previews:read",
  "metadata:write",
  "groups:write",
  "sync:write",
])

export type Scope = typeof Scope.Type

export class BearerToken extends Context.Service<BearerToken, Redacted.Redacted<string>>()(
  "@throwback/protocol/security/BearerToken",
) {}

export class RequiredScope extends Context.Service<RequiredScope, Scope>()(
  "@throwback/protocol/security/RequiredScope",
) {}

export class Authorization extends HttpApiMiddleware.Service<Authorization, { provides: BearerToken }>()(
  "@throwback/protocol/security/Authorization",
  {
    error: errors,
    security: { personalToken: HttpApiSecurity.bearer },
  },
) {}
