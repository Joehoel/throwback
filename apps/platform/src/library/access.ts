import type { Scope } from "@throwback/protocol/security"
import { Array as Arr, Context, Effect } from "effect"
import type { SqlClient } from "effect/sql/SqlClient"
import type { Fragment } from "effect/sql/Statement"

import { failure } from "./boundary.ts"

export interface Authority {
  readonly account: Effect.Effect<Fragment, never, SqlClient>
  readonly scopes: "full" | ReadonlyArray<Scope>
}

export class CurrentPrincipal extends Context.Service<CurrentPrincipal, Authority>()(
  "@throwback/platform/library/access/CurrentPrincipal",
) {}

export class ActiveAccount extends Context.Service<ActiveAccount, Fragment>()(
  "@throwback/platform/library/access/ActiveAccount",
) {}

export const authorize =
  <R>(principal: Effect.Effect<Authority, never, R>) =>
  (scope: Scope | "internal") =>
  <A, E, Env>(operation: Effect.Effect<A, E, Env>) =>
    Effect.gen(function* () {
      const { account, scopes } = yield* principal

      if (
        scopes !== "full" &&
        (scope === "internal" || !Arr.contains(scopes, "library:read") || !Arr.contains(scopes, scope))
      ) {
        return yield* failure("AccessDenied")
      }

      return yield* Effect.provideServiceEffect(operation, ActiveAccount, account)
    })
