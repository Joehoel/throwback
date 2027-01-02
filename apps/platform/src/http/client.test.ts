import { expect } from "@effect/vitest"
import { prefix, publicApi } from "@throwback/protocol"
import { RequiredScope, Scope } from "@throwback/protocol/security"
import { Effect, type Redacted, Context } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { HttpApiClient, type HttpApiEndpoint } from "effect/http-api"

import { json, origin } from "../api.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { it } from "../library/library.fixture.ts"
import { picture } from "../onedrive/drive.fixture.ts"
import { grant } from "./public.fixture.ts"

const connect = (send: (r: Request) => Effect.Effect<Response>, token: Redacted.Redacted<string>) => {
  const local = HttpClient.make((request) =>
    HttpClientRequest.toWeb(request).pipe(
      Effect.orDie,
      Effect.flatMap(send),
      Effect.map((response) => HttpClientResponse.fromWeb(request, response)),
    ),
  )

  return HttpApiClient.makeWith(publicApi, {
    baseUrl: origin,
    httpClient: local.pipe(HttpClient.mapRequest(HttpClientRequest.bearerToken(token))),
  })
}

it.live(
  "runs the generated client against all twelve public operations and the same browser library",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const scoped = Effect.fnUntraced(function* (letter: string, endpoint: HttpApiEndpoint.Top) {
        const scope = Context.getOrUndefined(endpoint.annotations, RequiredScope)

        if (scope === undefined) {
          return yield* Effect.die("Missing endpoint scope")
        }

        const rights: ReadonlyArray<Scope> = scope === "library:read" ? [scope] : ["library:read", scope]
        const { token } = yield* grant(drive.account.accountId, letter, rights)

        return yield* connect(drive.sendPublic, token)
      })

      const { groups, photos, sources } = publicApi.groups
      const api = yield* scoped("a", photos.endpoints.list)
      const previews = yield* scoped("b", photos.endpoints.preview)
      const metadata = yield* scoped("c", photos.endpoints.correct)
      const manage = yield* scoped("d", groups.endpoints.create)
      const sync = yield* scoped("e", sources.endpoints.sync)

      drive.responders.set("/items/camera/children", () => Response.json({ value: [picture(1), picture(2)] }))

      drive.responders.set("/items/image-2", () => Response.json(picture(2)))

      yield* library.scan()

      const [source] = yield* api.sources.list()

      expect(source.id).toBe(library.source.id)
      expect(source).not.toHaveProperty("checkpoint")

      const query = { before: "2024-09-01", from: "2024-08-01", limit: 1 }
      const first = yield* api.photos.list({ query })

      expect(first.photos).toHaveLength(1)
      expect(first.next).not.toBeNull()

      const last = yield* api.photos.list({ query: { ...query, after: first.next! } })
      const { id, revision } = first.photos[0]
      const params = { id }

      expect(last.next).toBeNull()
      expect(last.photos[0].id).not.toBe(id)

      const photo = yield* api.photos.get({ params })
      const original = yield* library.details(id)
      const preview = yield* previews.photos.preview({ params, query: { revision } })

      expect(photo).toEqual(original)
      expect(preview.image).toMatch(/^data:image\/jpeg;base64,/)

      const changes = { location: { latitude: 45, longitude: 15 }, orientation: 6, title: "Zomer" }
      const correct = metadata.photos.correct({ params, payload: { changes, revision } })
      const saved = yield* correct
      const stale = yield* Effect.flip(correct)
      const seen = yield* library.details(id)

      expect(saved).toEqual(seen)
      expect(saved.metadata).toEqual(changes)
      expect(saved.original).toEqual(photo.original)
      expect(stale._tag).toBe("Conflict")

      const payload = { photoIds: [id], requestId: yield* library.uuid, title: "Reis" }
      const group = yield* manage.groups.create({ payload })
      const retry = yield* manage.groups.create({ payload })
      const page = yield* api.groups.list({ query: {} })
      const selected = { id: group.id }
      const details = yield* api.groups.get({ params: selected })

      expect(retry).toEqual(group)
      expect(page.groups).toEqual([group])
      expect(details.photoIds).toEqual([id])

      const changed = yield* manage.groups.change({
        params: selected,
        payload: { revision: group.revision, title: "Vakantie" },
      })

      const outdated = yield* manage.groups
        .remove({ params: selected, query: { revision: group.revision } })
        .pipe(Effect.flip)

      expect(changed.title).toBe("Vakantie")
      expect(outdated._tag).toBe("Conflict")

      yield* manage.groups.remove({ params: selected, query: { revision: changed.revision } })

      const removed = yield* api.groups.get({ params: selected }).pipe(Effect.flip)
      const target = { params: { id: source.id } }
      const job = yield* sync.sources.sync(target)
      const current = yield* api.sources.syncStatus(target)

      expect(removed._tag).toBe("Missing")
      expect(current).toEqual(job)
      expect(drive.launches).toEqual([job.id])
    }).pipe(withDatabase),
)

it.live(
  "checks scopes and owner before contacting the provider or mutating data",
  ({ drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const other = yield* createAccount("b")
      const mine = yield* grant(drive.account.accountId, "a")
      const theirs = yield* grant(other.accountId, "b", Scope.literals)
      const read = yield* connect(drive.sendPublic, mine.token)
      const foreign = yield* connect(drive.sendPublic, theirs.token)

      yield* library.scan()

      const [photo] = (yield* read.photos.list({ query: {} })).photos
      const calls = drive.calls.length
      const params = { id: photo.id }
      const query = { revision: photo.revision }
      const group = { photoIds: [photo.id], requestId: yield* library.uuid, title: "No access" }
      const input = { params, payload: { ...query, changes: { title: "No access" } } }

      for (const [client, reason] of [
        [read, "Forbidden"],
        [foreign, "Missing"],
      ] as const) {
        const preview = yield* client.photos.preview({ params, query }).pipe(Effect.flip)
        const update = yield* client.photos.correct(input).pipe(Effect.flip)
        const sync = yield* client.sources.sync({ params: { id: photo.sourceId } }).pipe(Effect.flip)

        expect(preview._tag).toBe(reason)
        expect(update._tag).toBe(reason)
        expect(sync._tag).toBe(reason)
      }

      const create = yield* read.groups.create({ payload: group }).pipe(Effect.flip)
      const { id, revision } = yield* library.createGroup(group)

      const change = yield* read.groups
        .change({ params: { id }, payload: { revision, title: "No edit" } })
        .pipe(Effect.flip)

      const remove = yield* read.groups.remove({ params: { id }, query: { revision } }).pipe(Effect.flip)
      const page = yield* foreign.photos.list({ query: {} })

      expect(change._tag).toBe("Forbidden")
      expect(remove._tag).toBe("Forbidden")
      expect((yield* library.group(id)).revision).toBe(revision)

      expect(create._tag).toBe("Forbidden")
      expect(page.photos).toEqual([])
      expect(drive.calls).toHaveLength(calls)
      expect(drive.launches).toEqual([])
      expect((yield* library.photos()).photos).toEqual([photo])
    }).pipe(withDatabase),
)

it.live(
  "rechecks a revoked token between fetching and returning an image",
  ({ db, drive, library, withDatabase }) =>
    Effect.gen(function* () {
      const { token } = yield* grant(drive.account.accountId, "a", ["library:read", "previews:read"])
      const api = yield* connect(drive.sendPublic, token)

      yield* library.scan()

      const [photo] = (yield* api.photos.list({ query: {} })).photos

      drive.responders.set("/preview", () =>
        db`DELETE FROM personal_tokens`.pipe(
          Effect.orDie,
          Effect.as(
            new Response(new Uint8Array([255, 216, 255, 217]), { headers: { "Content-Type": "image/jpeg" } }),
          ),
        ),
      )

      const denied = yield* api.photos
        .preview({ params: { id: photo.id }, query: { revision: photo.revision } })
        .pipe(Effect.flip)

      const unauthorized = yield* api.sources.list().pipe(Effect.flip)

      expect(denied._tag).toBe("Conflict")
      expect(unauthorized._tag).toBe("InvalidToken")
    }).pipe(withDatabase),
)

it.live("keeps a provider retry delay without exposing its response", ({ drive, library, withDatabase }) =>
  Effect.gen(function* () {
    const { authorization } = yield* grant(drive.account.accountId, "a", ["library:read", "previews:read"])

    yield* library.scan()

    const [photo] = (yield* library.photos()).photos

    drive.responders.set(
      "/items/image-1/thumbnails/0",
      () => new Response("private response", { headers: { "Retry-After": "120" }, status: 429 }),
    )

    const path = prefix + "/photos/" + photo.id + "/preview?revision=" + photo.revision

    const response = yield* drive.sendPublic(new Request(origin + path, { headers: { authorization } }))

    expect(response.status).toBe(503)
    expect(response.headers.get("Retry-After")).toBe("120")

    const body = yield* json(response)

    expect(body).toEqual({
      status: 503,
      title: "Service temporarily unavailable",
      type: "urn:throwback:unavailable",
    })
  }).pipe(withDatabase),
)
