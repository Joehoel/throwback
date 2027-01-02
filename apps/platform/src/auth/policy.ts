import { Context, Duration, Effect, Schema } from "effect"
import { HttpApiError } from "effect/http-api"

export class Origin extends Context.Service<Origin, string>()("@throwback/platform/auth/policy/Origin") {}

export const challengeLifetime = Duration.minutes(5)
export const sessionLifetime = Duration.days(30)

const unavailable = () => HttpApiError.ServiceUnavailable.make({})

type Options = { rpID: string; timeout: number }

type Verification = { expectedOrigin: string; expectedRPID: string; requireUserVerification: true }

export const optionsFor = <S extends Schema.Decoder<unknown>>(schema: S) => {
  const decode = Schema.decodeUnknownEffect(schema)

  return Effect.fnUntraced(function* (
    generate: (options: Options) => Promise<{ readonly challenge: string }>,
  ) {
    const origin = yield* Origin

    const response = yield* Effect.tryPromise({
      catch: unavailable,
      try: () => generate({ rpID: new URL(origin).hostname, timeout: Duration.toMillis(challengeLifetime) }),
    })

    return yield* decode(response).pipe(Effect.mapError(unavailable))
  })
}

export const verify = Effect.fnUntraced(function* <A>(check: (options: Verification) => Promise<A>) {
  const origin = yield* Origin

  return yield* Effect.tryPromise({
    catch: () => HttpApiError.Unauthorized.make({}),
    try: () =>
      check({
        expectedOrigin: origin,
        expectedRPID: new URL(origin).hostname,
        requireUserVerification: true,
      }),
  })
})
