import { Day, Location, Orientation } from "@throwback/protocol/metadata"
import { Photo } from "@throwback/protocol/photo"
import { Array as Arr, Predicate, Schema, String as Str } from "effect"

import type { Asset } from "../library/provider.ts"
import { ItemId } from "../protocol/onedrive.ts"

const optional = <S extends Schema.Top>(schema: S) => schema.pipe(Schema.NullOr, Schema.optionalKey)

export const Item = Schema.Struct({
  description: optional(Schema.String),
  eTag: optional(Schema.String),
  file: Schema.optional(Schema.Struct({ mimeType: Schema.optional(Schema.String) })),
  folder: Schema.optional(Schema.Struct({})),
  id: ItemId,
  image: optional(Schema.Struct({ height: optional(Schema.Int), width: optional(Schema.Int) })),
  location: optional(
    Schema.Struct({ latitude: optional(Schema.Finite), longitude: optional(Schema.Finite) }),
  ),
  name: Schema.String,
  package: Schema.optional(Schema.Unknown),
  parentReference: Schema.optional(
    Schema.Struct({ driveId: Schema.optional(Schema.String), id: Schema.optional(ItemId) }),
  ),
  photo: optional(
    Schema.Struct({
      orientation: optional(Schema.Int),
      takenDateTime: optional(Schema.String),
    }),
  ),
  remoteItem: Schema.optional(Schema.Unknown),
  root: Schema.optional(Schema.Unknown),
})

export type Item = typeof Item.Type

const isTime = Schema.is(Photo.fields.capturedAt)
const isDay = Schema.is(Day)
const isLocation = Schema.is(Location)
const isOrientation = Schema.is(Orientation)

export const remoteOrPackage = (item: Pick<Item, "remoteItem" | "package">) =>
  Predicate.isTruthy(item.remoteItem) || Predicate.isTruthy(item.package)

export const isPhoto = (item: Item) =>
  item.file !== undefined &&
  item.folder === undefined &&
  /^image\/(?:jpeg|png|heic|heif|webp|avif)$/i.test(item.file.mimeType ?? "")

export const capture = (item: Item) => {
  const capturedAt = item.photo?.takenDateTime

  if (capturedAt !== null && isTime(capturedAt)) {
    return { capturedAt, captureSource: "provider" } as const
  }

  const parts = /(?:^|\D)((?:19|20)\d\d)[-_]?(0[1-9]|1[0-2])[-_]?(0[1-9]|[12]\d|3[01])(?:\D|$)/.exec(
    item.name,
  )

  const day = parts && Arr.join(Arr.drop(parts, 1), "-")

  if (isDay(day)) {
    return { capturedAt: day, captureSource: "filename" } as const
  }

  return { capturedAt: null, captureSource: null }
}

export const asset = (item: Item) =>
  ({
    ...capture(item),
    height: item.image?.height ?? null,
    name: item.name,
    original: {
      location: isLocation(item.location) ? item.location : null,
      orientation: isOrientation(item.photo?.orientation) ? item.photo.orientation : null,
      title: Str.trim(item.description ?? "") || null,
    },
    remoteId: item.id,
    version: item.eTag ?? null,
    width: item.image?.width ?? null,
  }) satisfies Asset
