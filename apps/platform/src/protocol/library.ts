import { id } from "@throwback/protocol/photo"
import { Source as PublicSource } from "@throwback/protocol/sources"
import { Schema } from "effect"

export const Source = Schema.Struct({
  ...PublicSource.fields,
  checkpoint: Schema.NullOr(id),
})

export { SyncInput, SyncRun, SyncStep } from "./sync.ts"

export { Photos, PhotoQuery } from "@throwback/protocol/photos"
