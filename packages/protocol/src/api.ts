import { Context, Schema } from "effect"
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api"

import { CorrectPhoto } from "./correction.ts"
import { bodyErrors, Problem } from "./errors.ts"
import { ChangeGroup, CreateGroup, Group, GroupDetails, GroupQuery, Groups } from "./groups.ts"
import { documentApi, documentOperation } from "./openapi.ts"
import { id, PhotoDetails, revision, Thumbnail } from "./photo.ts"
import { PhotoQuery, Photos } from "./photos.ts"
import { Authorization, RequiredScope, type Scope } from "./security.ts"
import { Source } from "./sources.ts"
import { SyncRun } from "./sync.ts"

export const prefix = "/api/v1"
export const oauthEndpoints = { authorizationUrl: "/oauth/authorize", tokenUrl: "/oauth/token" } as const
const params = { id }

const operation = (summary: string, description: string, scope: Scope = "library:read") => {
  const scopes = scope === "library:read" ? [scope] : ["library:read", scope]

  return OpenApi.annotations({
    description:
      description +
      (scope === "library:read" ? " Requires library:read." : " Requires library:read and " + scope + "."),
    override: { security: [{ personalToken: [] }, { oauth: scopes }], "x-throwback-scopes": scopes },
    summary,
    transform: documentOperation,
  }).pipe(Context.add(RequiredScope, scope))
}

const sources = HttpApiGroup.make("sources").add(
  HttpApiEndpoint.get("list", "/sources", { success: Schema.Array(Source) }).annotateMerge(
    operation(
      "List connected photo sources",
      "Includes the selected folder and the most recent completed scan.",
    ),
  ),
  HttpApiEndpoint.post("sync", "/sources/:id/sync", {
    error: Problem.TooLarge,
    params,
    success: SyncRun.pipe(HttpApiSchema.status(202)),
  }).annotateMerge(
    operation(
      "Start a background sync",
      "Returns the active run when one is in progress. Poll the same URL with GET.",
      "sync:write",
    ),
  ),
  HttpApiEndpoint.get("syncStatus", "/sources/:id/sync", {
    params,
    success: Schema.NullOr(SyncRun),
  }).annotateMerge(
    operation("Get sync status", "Returns the most recent run, or null before the first sync."),
  ),
)

const photos = HttpApiGroup.make("photos").add(
  HttpApiEndpoint.get("list", "/photos", { query: PhotoQuery, success: Photos }).annotateMerge(
    operation(
      "Search the library",
      "Dates include from and exclude before. Pass next as after with unchanged filters until next is null.",
    ),
  ),
  HttpApiEndpoint.get("get", "/photos/:id", { params, success: PhotoDetails }).annotateMerge(
    operation("Get a photo", "Includes the original metadata, local corrections and effective values."),
  ),
  HttpApiEndpoint.get("preview", "/photos/:id/preview", {
    params,
    query: { revision },
    success: Schema.Struct({ image: Thumbnail }).annotate({ identifier: "Preview" }),
  }).annotateMerge(
    operation(
      "Get a photo preview",
      "Returns a bounded image data URL or null if unavailable. Refresh the photo after a revision conflict.",
      "previews:read",
    ),
  ),
  HttpApiEndpoint.patch("correct", "/photos/:id/correction", {
    error: bodyErrors,
    params,
    payload: CorrectPhoto,
    success: PhotoDetails,
  }).annotateMerge(
    operation(
      "Correct photo metadata",
      "Only updates Throwback. Pass the current revision. Omitted fields are unchanged. Null clears a correction. Reviewed changes require reviewed=true when needsReview is set.",
      "metadata:write",
    ),
  ),
)

const groups = HttpApiGroup.make("groups").add(
  HttpApiEndpoint.get("list", "/groups", { query: GroupQuery, success: Groups }).annotateMerge(
    operation("List groups", "Use next as after to request another page."),
  ),
  HttpApiEndpoint.get("get", "/groups/:id", { params, success: GroupDetails }).annotateMerge(
    operation("Get a group", "Includes visible photo IDs and the number of unavailable members."),
  ),
  HttpApiEndpoint.post("create", "/groups", {
    error: bodyErrors,
    payload: CreateGroup,
    success: Group.pipe(HttpApiSchema.status(201)),
  }).annotateMerge(
    operation(
      "Create a group",
      "Reuse the requestId with the same title and members when retrying.",
      "groups:write",
    ),
  ),
  HttpApiEndpoint.patch("change", "/groups/:id", {
    error: bodyErrors,
    params,
    payload: ChangeGroup,
    success: GroupDetails,
  }).annotateMerge(
    operation(
      "Update a group",
      "Use the current revision and supply a title or disjoint lists of photo IDs to add and remove.",
      "groups:write",
    ),
  ),
  HttpApiEndpoint.delete("remove", "/groups/:id", {
    error: Problem.TooLarge,
    params,
    query: { revision },
  }).annotateMerge(
    operation(
      "Delete a group",
      "Removes the group at the given revision. Photos remain in the library.",
      "groups:write",
    ),
  ),
)

export const publicApi = HttpApi.make("throwback-public")
  .add(sources, photos, groups)
  .prefix(prefix)
  .annotate(HttpApi.QueryParseOptions, { onExcessProperty: "error" })
  .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" })
  .middleware(HttpApiMiddleware.ProblemDetails)
  .middleware(Authorization)
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Search, group and curate your personal photo library. Use a Bearer token from a registered OAuth client (authorization code with S256 PKCE) or create a personal access token in your account. Browser sessions are not accepted. " +
        "Times expressed as integers are Unix seconds. Ignore additional fields in responses. Send JSON bodies of at most 64 KiB. " +
        "Request validation can return an input error before the token and its permissions have been verified. " +
        "Rate limits apply per IP and per personal token or OAuth connection. On 429 or 503, wait for the number of seconds in Retry-After.",
      servers: [{ url: "/" }],
      title: "Throwback API",
      transform: documentApi(oauthEndpoints),
      version: "1.0.0",
    }),
  )
