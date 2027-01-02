import { makeMethods } from "@effect/vitest"
import { Context, Deferred, Effect, Function, Schema, Layer, ManagedRuntime, String as Str } from "effect"
import { FetchHttpClient } from "effect/http"
import { SqlClient } from "effect/sql/SqlClient"

import { origin, apiTest, encode, readBody } from "../api.fixture.ts"
import { handler, publicHandler } from "../api.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { TokenLimit } from "../http/security.ts"
import { StartSync } from "../library/runs.ts"
import { Preview } from "../protocol/onedrive.ts"
import { providers } from "../providers.ts"
import { api } from "./endpoint.ts"

const drivePath = new URL(api).pathname

export const bindings = {
  ONEDRIVE_CLIENT_ID: "throwback-web",
  ONEDRIVE_CLIENT_SECRET: "test-only-credential",
  SOURCE_ENCRYPTION_KEY: Str.repeat("ab", 32),
}

export const folder = ({ id, name, parent = "root" }: { id: string; name: string; parent?: string }) => ({
  folder: { childCount: 8 },
  id,
  name,
  parentReference: { driveId: "drive-a", id: parent },
})

const makePicture = (n: number, parent = "camera") => ({
  file: { mimeType: "image/jpeg" },
  id: "image-" + n,
  name: "20240815_" + n + ".jpg",
  parentReference: { driveId: "drive-a", id: parent },
})

export const picture = Function.dual<
  (parent: string) => (index: number) => ReturnType<typeof makePicture>,
  typeof makePicture
>((args) => typeof args[0] === "number", makePicture)

export const grant = (suffix = "1") =>
  Response.json({
    access_token: "access-example-" + suffix,
    expires_in: 3600,
    refresh_token: "refresh-example-" + suffix,
    scope: "Files.Read",
    token_type: "Bearer",
  })

export const microsoft = () => {
  const calls: Array<Request> = []
  const camera = folder({ id: "camera", name: "Camera-album", parent: "pictures" })

  const responders = new Map<
    string,
    (request: Request) => Response | Effect.Effect<Response, Schema.SchemaError>
  >()

  const tokens: Array<URLSearchParams> = []

  const dispatch = Effect.fnUntraced(function* (req: Request) {
    calls.push(req)

    const url = new URL(req.url)

    const path = Str.startsWith(url.pathname, drivePath)
      ? Str.slice(url.pathname, drivePath.length)
      : url.pathname

    const respond = responders.get(path)

    const token = url.hostname === "login.microsoftonline.com" && path === "/consumers/oauth2/v2.0/token"
    const image = url.hostname === "cdn.files.1drv.com" || url.hostname === "westeurope1-mediap.svc.ms"

    if (token) {
      const body = yield* Effect.promise(() => req.clone().text())

      tokens.push(new URLSearchParams(body))
    } else if (!image && url.hostname !== "graph.microsoft.com") {
      return new Response(null, { status: 400 })
    }

    if (respond !== undefined) {
      const res = respond(req)

      return Effect.isEffect(res) ? yield* res : res
    }

    if (token) {
      return grant(String(tokens.length))
    }

    if (image) {
      return new Response(new Uint8Array([255, 216, 255, 217]), { headers: { "Content-Type": "image/jpeg" } })
    }

    if (path === "") {
      return Response.json({ driveType: "personal", id: "drive-a" })
    }

    if (path === "/special/cameraroll" || path === "/items/camera") {
      return Response.json(camera)
    }

    if (path === "/items/camera/children") {
      return Response.json({ value: [picture(1)] })
    }

    if (path === "/items/image-1") {
      return Response.json(picture(1))
    }

    if (Str.endsWith(path, "/thumbnails/0")) {
      return Response.json({ medium: { url: "https://cdn.files.1drv.com/preview?signature=private" } })
    }

    return new Response(null, { status: 404 })
  })

  const transport = (input: RequestInfo | URL, init?: RequestInit) =>
    Effect.runPromise(dispatch(new Request(input, init)))

  return { calls, dispatch, responders, tokens, transport }
}

const connect = readBody(Schema.Struct({ url: Schema.String }))
const decodePreview = readBody(Preview)

export const driveTest = apiTest.extend("drive", ({ db, withDatabase }, { onCleanup }) =>
  Effect.gen(function* () {
    const account = yield* createAccount("a")

    const { calls, responders, tokens, transport } = microsoft()

    const launches: Array<string> = []

    const services = Context.make(SqlClient, db).pipe(
      Context.add(TokenLimit, () => Effect.void),
      Context.add(StartSync, (id) =>
        Effect.sync(() => {
          launches.push(id)
        }),
      ),
      Context.add(FetchHttpClient.Fetch, transport as typeof fetch),
    )

    const runtime = ManagedRuntime.make(
      providers({ ...bindings, AUTH_ORIGIN: origin }).pipe(
        Layer.provideMerge(Layer.succeedContext(services)),
      ),
    )

    onCleanup(() => runtime.dispose())

    const context = yield* runtime.contextEffect

    const send = handler(Layer.succeedContext(context))

    const call = Effect.fnUntraced(function* (
      path: string,
      method = "GET",
      payload?: unknown,
      cookie = account.cookie,
    ) {
      const body = payload === undefined ? undefined : yield* encode(payload)

      return yield* send(
        new Request(origin + path, {
          body,
          headers: { "Content-Type": "application/json", Cookie: cookie, Origin: origin },
          method,
        }),
      )
    })

    const request = (path: string, method = "GET", payload?: unknown, cookie?: string) =>
      call("/api/onedrive" + path, method, payload, cookie)

    const defer = Effect.fnUntraced(function* (path: string) {
      const started = yield* Deferred.make<void>()
      const reply = yield* Deferred.make<Response>()

      responders.set(path, () =>
        Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(reply))),
      )

      return {
        resolve: (response: Response) => Deferred.succeed(reply, response),
        started: Deferred.await(started),
      }
    })

    const start = (cookie?: string) =>
      request("/connect", "POST", {}, cookie).pipe(
        Effect.flatMap(connect),
        Effect.map(({ url }) => new URL(url)),
      )

    const callback = (state: string, cookie?: string, query = "code=example") =>
      request("/callback?state=" + state + "&" + query, "GET", undefined, cookie)

    const link = (cookie?: string) =>
      Effect.flatMap(start(cookie), (url) => callback(url.searchParams.get("state")!, cookie))

    const preview = (month: string | null = null, cursor: string | null = null) =>
      request("/preview", "POST", { cursor, month })

    const readPreview = (...args: Parameters<typeof preview>) =>
      Effect.flatMap(preview(...args), decodePreview)

    return {
      account,
      call,
      callback,
      calls,
      defer,
      launches,
      link,
      preview,
      provide: Effect.provideContext(context),
      readPreview,
      request,
      responders,
      sendPublic: publicHandler(Layer.succeedContext(context)),
      start,
      tokens,
    }
  }).pipe(withDatabase, Effect.runPromise),
)

export const it = makeMethods(driveTest)
