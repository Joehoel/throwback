import { Array as Arr, Duration, Effect, Schema } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { SqlClient } from "effect/sql/SqlClient"

import { identity } from "../account/identity.ts"
import { options, verifyIssue } from "../account/token-challenge.ts"
import { consentCookie, sessionCookie } from "../auth/cookies.ts"
import { identifier } from "../auth/crypto.ts"
import { challengeLifetime } from "../auth/policy.ts"
import { api } from "../contract.ts"
import { databaseError, decodeRow, owner } from "../data/database.ts"
import { Consent, type Choice } from "../protocol/oauth.ts"
import type { Assertion } from "../protocol/passkeys.ts"
import { begin, inspect } from "./authorize.ts"
import { sdk } from "./server.ts"

const decodeRequest = decodeRow(Schema.Struct({ url: Schema.NonEmptyString }))
const encode = Schema.encodeEffect(Schema.fromJsonString(Consent.fields.scopes))
const validName = Schema.is(Consent.fields.name)
const gone = () => HttpApiError.Gone.make({})
const unavailable = () => HttpApiError.ServiceUnavailable.make({})

const pending = Effect.fn("OAuth.pending")(function* (id: string, mode: "open" | "bound") {
  const browser = yield* consentCookie.read.pipe(Effect.mapError(gone))
  const session = yield* sessionCookie.read
  const account = yield* owner(session)
  const sql = yield* SqlClient

  const active = sql`id = ${id} AND browser_hash = ${browser} AND expires_at > unixepoch() AND EXISTS (${account})`
  const bound = sql`${active} AND session_hash = ${session}`

  const [row] = yield* (
    mode === "open"
      ? sql`UPDATE oauth_requests SET session_hash = ${session} WHERE ${active}
        AND (session_hash IS NULL OR session_hash = ${session}) RETURNING url`
      : sql`SELECT url FROM oauth_requests WHERE ${bound}`
  ).pipe(databaseError)

  if (row === undefined) {
    return yield* gone()
  }

  const { url } = yield* decodeRequest(row)

  const parsed = yield* inspect(url).pipe(
    Effect.mapError((error) => (Schema.is(HttpApiError.ServiceUnavailable)(error) ? error : gone())),
  )

  return { ...parsed, bound, session }
})

const clientName = Effect.fn("OAuth.clientName")(function* ({
  api,
  info,
}: Effect.Success<ReturnType<typeof pending>>) {
  const client = yield* Effect.tryPromise({ catch: unavailable, try: () => api.lookupClient(info.clientId) })

  if (!validName(client?.clientName) || client.tokenEndpointAuthMethod !== "client_secret_basic") {
    return yield* gone()
  }

  return client.clientName
})

const open = Effect.fn("OAuth.open")(function* (id: string) {
  const request = yield* pending(id, "open")
  const name = yield* clientName(request)
  const { displayName } = yield* identity(request.session)

  return { account: displayName, host: new URL(request.info.redirectUri).host, name, scopes: request.scopes }
})

const select = Effect.fn("OAuth.select")(function* (requestId: string, { scopes }: typeof Choice.Type) {
  const request = yield* pending(requestId, "bound")

  if (!Arr.every(scopes, (scope) => Arr.contains(request.scopes, scope))) {
    return yield* gone()
  }

  return yield* options({ requestId, scopes })
})

const approve = Effect.fn("OAuth.approve")(function* (id: string, assertion: typeof Assertion.Type) {
  const request = yield* pending(id, "bound")
  const name = yield* clientName(request)
  const { account, recordUse, settings, verified } = yield* verifyIssue(assertion)

  if (!("requestId" in settings) || settings.requestId !== id) {
    return yield* HttpApiError.Unauthorized.make({})
  }

  const grants = yield* encode(settings.scopes).pipe(databaseError)
  const userId = yield* identifier
  const sql = yield* SqlClient
  const created = sql`SELECT 1 FROM oauth_connections WHERE id = ${userId}`

  const atCapacity = sql`SELECT 1 FROM oauth_connections WHERE account_id = (${account}) AND expires_at > unixepoch()
        GROUP BY account_id HAVING count(*) >= 20`

  const [, inserted] = yield* sql
    .batch([
      sql`DELETE FROM oauth_connections WHERE account_id = (${account}) AND expires_at <= unixepoch()`,
      sql`INSERT INTO oauth_connections (id,account_id,client_id,name,scopes,expires_at)
      SELECT ${userId},p.account_id,${request.info.clientId},${name},${grants},unixepoch()+${Duration.toSeconds(challengeLifetime)}
      FROM (${verified}) p WHERE EXISTS (SELECT 1 FROM oauth_requests WHERE ${request.bound})
      AND NOT EXISTS (${atCapacity}) RETURNING id`,
      recordUse(created),
      sql`DELETE FROM oauth_requests WHERE id = ${id} AND EXISTS (${created})`,
    ])
    .pipe(databaseError)

  if (Arr.isReadonlyArrayEmpty(inserted)) {
    const [full] = yield* atCapacity.pipe(databaseError)

    if (full !== undefined) {
      return yield* HttpApiError.Conflict.make({})
    }

    return yield* gone()
  }

  yield* consentCookie.clear

  return yield* Effect.tryPromise({
    catch: unavailable,
    try: () =>
      request.api.completeAuthorization({
        metadata: {},
        props: {},
        request: request.info,
        revokeExistingGrants: false,
        scope: [...settings.scopes],
        userId,
      }),
  })
})

const deny = Effect.fn("OAuth.deny")(function* (id: string) {
  const { bound, info } = yield* pending(id, "bound")
  const sql = yield* SqlClient
  const removed = yield* sql`DELETE FROM oauth_requests WHERE ${bound} RETURNING id`.pipe(databaseError)

  if (Arr.isReadonlyArrayEmpty(removed)) {
    return yield* gone()
  }

  yield* consentCookie.clear

  const { authorizationErrorRedirect } = yield* sdk

  return { redirectTo: authorizationErrorRedirect(info, "access_denied") }
})

export const oauthHandlers = HttpApiBuilder.group(api, "oauth", (routes) =>
  routes
    .handleRaw("authorize", ({ request }) => begin(request.url))
    .handle("open", ({ params }) => open(params.id))
    .handle("options", ({ params, payload }) => select(params.id, payload))
    .handle("approve", ({ params, payload }) => approve(params.id, payload))
    .handle("deny", ({ params }) => deny(params.id)),
)
