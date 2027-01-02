import { Thumbnail } from "@throwback/protocol/photo"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api"

export const ItemId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9!_-]{1,256}$/))
export const Month = Schema.String.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])$/))
const cursor = Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{40,16384}$/)))
const name = Schema.String.check(Schema.isBetweenLength(1, 512))
const folder = Schema.Struct({ id: ItemId, name })

export const Connection = Schema.TaggedUnion({
  Disabled: {},
  Disconnected: {},
  Linked: { folder: Schema.NullOr(folder) },
})

export const Folders = Schema.Struct({
  camera: Schema.NullOr(folder),
  current: Schema.NullOr(folder),
  folders: Schema.Array(folder),
  next: cursor,
  parent: Schema.NullOr(ItemId),
})

export const Preview = Schema.Struct({
  folder,
  month: Schema.NullOr(Month),
  next: cursor,
  photos: Schema.Array(
    Schema.Struct({
      date: Schema.NullOr(Schema.String),
      image: Thumbnail,
      name,
    }),
  ),
})

const error = [
  HttpApiError.UnauthorizedNoContent,
  HttpApiError.ForbiddenNoContent,
  HttpApiError.ConflictNoContent,
  HttpApiError.NotFoundNoContent,
  HttpApiError.ServiceUnavailableNoContent,
]

export const onedrive = HttpApiGroup.make("onedrive").add(
  HttpApiEndpoint.get("status", "/api/onedrive", { error, success: Connection }),
  HttpApiEndpoint.post("connect", "/api/onedrive/connect", {
    error,
    payload: Schema.Struct({}),
    success: Schema.Struct({
      url: Schema.String.check(
        Schema.isStartingWith("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?"),
      ),
    }),
  }),
  HttpApiEndpoint.get("callback", "/api/onedrive/callback"),
  HttpApiEndpoint.post("folders", "/api/onedrive/folders", {
    error,
    payload: Schema.Struct({ cursor, id: Schema.NullOr(ItemId) }),
    success: Folders,
  }),
  HttpApiEndpoint.post("select", "/api/onedrive/folder", { error, payload: Schema.Struct({ id: ItemId }) }),
  HttpApiEndpoint.post("preview", "/api/onedrive/preview", {
    error,
    payload: Schema.Struct({ cursor, month: Schema.NullOr(Month) }),
    success: Preview,
  }),
  HttpApiEndpoint.delete("disconnect", "/api/onedrive", { error }),
)
