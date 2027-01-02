import { Array as Arr, Effect, Predicate, Schema, Struct } from "effect"
import { HttpApiError } from "effect/http-api"

import { ItemId } from "../protocol/onedrive.ts"
import { api, endpoint } from "./endpoint.ts"
import { CurrentDrive, get } from "./graph.ts"
import { Item, isPhoto, remoteOrPackage } from "./metadata.ts"

const personal = Schema.Struct({ driveType: Schema.Literal("personal"), id: ItemId })

const page = Schema.Struct({
  "@odata.nextLink": Schema.optional(Schema.String),
  value: Schema.Array(Item),
})

const folderFields = "id,name,folder,parentReference,remoteItem,package,root"
const photoFields = folderFields + ",file,photo"
const libraryFields = photoFields + ",description,eTag,image,location"
const projection = { folders: folderFields, library: libraryFields, preview: photoFields }
const invalid = () => HttpApiError.ServiceUnavailable.make({})

const isLocal = (file: Item, driveId: string) =>
  file.parentReference?.driveId === driveId && !remoteOrPackage(file)

export const photoItem = Effect.fn("OneDrive.photoItem")(function* (id: string) {
  const { externalId: driveId } = yield* CurrentDrive
  const found = yield* get(new URL(api + "/items/" + id + "?$select=" + libraryFields), Item)

  if (found.id !== id || !isLocal(found, driveId) || !isPhoto(found)) {
    return yield* HttpApiError.NotFound.make({})
  }

  return found
})

const details = Effect.fn("OneDrive.details")(function* (driveId: string, path: string) {
  const found = yield* get(new URL(api + "/" + path + "?$select=" + folderFields), Item)

  if (Predicate.isTruthy(found.root)) {
    return null
  }

  if (found.folder === undefined || !isLocal(found, driveId)) {
    return yield* HttpApiError.NotFound.make({})
  }

  return { id: found.id, name: found.name, parent: found.parentReference?.id ?? null }
})

export const camera = (driveId: string) =>
  details(driveId, "special/cameraroll").pipe(
    Effect.map((found) => (found === null ? null : Struct.pick(found, ["id", "name"]))),
    Effect.catchTag(["Forbidden", "NotFound"], () => Effect.succeed(null)),
  )

export const personalDrive = Effect.gen(function* () {
  const { id } = yield* get(new URL(api + "?$select=id,driveType"), personal)
  const source = yield* camera(id)

  return { driveId: id, source }
})

export const folder = Effect.fn("OneDrive.folder")(function* (id: string) {
  const { externalId: driveId } = yield* CurrentDrive
  const found = yield* details(driveId, "items/" + id)

  if (found !== null && found.id !== id) {
    return yield* HttpApiError.NotFound.make({})
  }

  return found
})

export const children = Effect.fn("OneDrive.children")(function* (
  id: string | null,
  next: string | null,
  mode: keyof typeof projection,
) {
  const { externalId: driveId } = yield* CurrentDrive
  const path = id === null ? "root/children" : "items/" + id + "/children"
  const { first, parse } = endpoint({ driveId, path })

  const url = next === null ? first : parse(next)

  if (url === null) {
    return yield* invalid()
  }

  if (next === null) {
    url.searchParams.set("$select", projection[mode])

    url.searchParams.set("$top", "100")

    if (mode === "preview") {
      url.searchParams.set("$orderby", "name desc")
    }
  }

  const result = yield* get(url, page, next === null ? "single" : "continuation")
  const link = result["@odata.nextLink"]

  if (link !== undefined && (parse(link) === null || link === url.href)) {
    return yield* invalid()
  }

  const items = Arr.filter(
    result.value,
    (entry) => isLocal(entry, driveId) && (id === null || entry.parentReference?.id === id),
  )

  return { items, next: link ?? null }
})
