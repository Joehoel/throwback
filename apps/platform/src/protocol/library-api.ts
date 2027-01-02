import { CorrectPhoto } from "@throwback/protocol/correction"
import { ChangeGroup, CreateGroup, Group, GroupDetails, GroupQuery } from "@throwback/protocol/groups"
import { id, PhotoDetails, revision, Thumbnail } from "@throwback/protocol/photo"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api"

import { Source, SyncInput, SyncRun, SyncStep, Photos, PhotoQuery } from "./library.ts"

const error = [
  HttpApiError.UnauthorizedNoContent,
  HttpApiError.BadRequestNoContent,
  HttpApiError.NotFoundNoContent,
  HttpApiError.ConflictNoContent,
  HttpApiError.ServiceUnavailableNoContent,
  HttpApiError.ForbiddenNoContent,
  HttpApiError.GoneNoContent,
]

const params = { id }

export const library = HttpApiGroup.make("library").add(
  HttpApiEndpoint.get("sources", "/api/library/sources", { error, success: Schema.Array(Source) }),
  HttpApiEndpoint.post("sync", "/api/library/sources/:id/sync", {
    error,
    params,
    payload: SyncInput,
    success: SyncRun.pipe(HttpApiSchema.status(202)),
  }),
  HttpApiEndpoint.get("syncStatus", "/api/library/sources/:id/sync", {
    error,
    params,
    success: Schema.NullOr(SyncRun),
  }),
  HttpApiEndpoint.post("syncStep", "/api/library/sources/:id/sync/step", {
    error,
    params,
    payload: SyncInput,
    success: SyncStep,
  }),
  HttpApiEndpoint.get("photos", "/api/library/photos", { error, query: PhotoQuery, success: Photos }),
  HttpApiEndpoint.get("photo", "/api/library/photos/:id", { error, params, success: PhotoDetails }),
  HttpApiEndpoint.get("preview", "/api/library/photos/:id/preview", {
    error,
    params,
    query: { revision },
    success: Schema.Struct({ image: Thumbnail }),
  }),
  HttpApiEndpoint.patch("correct", "/api/library/photos/:id/correction", {
    error,
    params,
    payload: CorrectPhoto,
    success: PhotoDetails,
  }),
  HttpApiEndpoint.get("groups", "/api/library/groups", {
    error,
    query: GroupQuery,
    success: Schema.Struct({ groups: Schema.Array(Group), next: Schema.NullOr(id) }),
  }),
  HttpApiEndpoint.get("group", "/api/library/groups/:id", { error, params, success: GroupDetails }),
  HttpApiEndpoint.post("createGroup", "/api/library/groups", { error, payload: CreateGroup, success: Group }),
  HttpApiEndpoint.patch("changeGroup", "/api/library/groups/:id", {
    error,
    params,
    payload: ChangeGroup,
    success: GroupDetails,
  }),
  HttpApiEndpoint.delete("deleteGroup", "/api/library/groups/:id", { error, params, query: { revision } }),
)
