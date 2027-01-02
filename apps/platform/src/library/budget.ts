import { Context, Effect, MutableRef } from "effect"
import { HttpApiError } from "effect/http-api"

// WARNING: Workers Free counts external requests across the entire Workflow instance.
export const handoffAt = 40
export const requestLimit = 48

export const RequestCount = Context.Reference<MutableRef.MutableRef<number> | null>(
  "@throwback/platform/library/budget/RequestCount",
  { defaultValue: () => null },
)

export const countRequest = Effect.gen(function* () {
  const count = yield* RequestCount

  if (count !== null) {
    MutableRef.increment(count)

    if (count.current > requestLimit) {
      return yield* HttpApiError.ServiceUnavailable.make({})
    }
  }
})
