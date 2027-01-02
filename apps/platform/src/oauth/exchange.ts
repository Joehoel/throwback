import { Array as Arr, Duration, Effect, Ref } from "effect"
import { SqlClient } from "effect/sql/SqlClient"

export const lifetime = Duration.toSeconds(Duration.days(90))

interface Exchange {
  readonly clientId: string
  readonly grantId: string
  readonly grantType: string
  readonly userId: string
}

const check = <A, E>(rows: Effect.Effect<ReadonlyArray<A>, E>) =>
  rows.pipe(
    Effect.mapError(() => "temporarily_unavailable" as const),
    Effect.filterOrFail(Arr.isReadonlyArrayNonEmpty, () => "invalid_grant" as const),
    Effect.asVoid,
  )

export const exchange = Effect.gen(function* () {
  const sql = yield* SqlClient

  const commit = yield* Ref.make<Effect.Effect<void, "temporarily_unavailable" | "invalid_grant">>(
    Effect.void,
  )

  const prepare = Effect.fn("OAuth.prepare")(function* ({ clientId, grantId, grantType, userId }: Exchange) {
    const expected = grantType === "authorization_code" ? sql`grant_id IS NULL` : sql`grant_id = ${grantId}`
    const active = sql`id = ${userId} AND client_id = ${clientId} AND expires_at > unixepoch() AND ${expected}`

    yield* check(sql`SELECT 1 FROM oauth_connections WHERE ${active}`)

    yield* Ref.set(
      commit,
      check(sql`UPDATE oauth_connections SET grant_id = ${grantId}, renewed_at = unixepoch(),
      expires_at = unixepoch() + ${lifetime} WHERE ${active} RETURNING 1`),
    )
  })

  const finish = (response: Response) =>
    response.ok ? Ref.get(commit).pipe(Effect.flatten, Effect.as(response)) : Effect.succeed(response)

  const revoke = (id: string, grantId: string) =>
    sql`DELETE FROM oauth_connections WHERE id=${id} AND (grant_id IS NULL OR grant_id=${grantId})`.pipe(
      Effect.asVoid,
    )

  return { finish, prepare, revoke }
})
