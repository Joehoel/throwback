import type * as Apps from "@distilled.cloud/microsoft/graph/applications"
import { Array, Result } from "effect"
import type { ClientId } from "../Clients.ts"
import { RegistrationConflict } from "../Errors.ts"

export const graphId = "00000003-0000-0000-c000-000000000000"

export type Target = { appId: ClientId } | { uniqueName: string }
export interface Registration {
  target: Target
  reservedIds?: string[]
  displayName: string
  access: Apps.ResourceAccess[]
  audience: "PersonalMicrosoftAccount" | "AzureADMyOrg"
}

export function manifest(props: Registration) {
  return {
    displayName: props.displayName,
    signInAudience: props.audience,
    isFallbackPublicClient: props.audience === "PersonalMicrosoftAccount",
    api: { requestedAccessTokenVersion: 2 },
    requiredResourceAccess: [{ resourceAppId: graphId, resourceAccess: props.access }],
  }
}

export type Patch = Partial<ReturnType<typeof manifest>>
const missing = Array.differenceWith<Apps.ResourceAccess>((a, b) => a.id === b.id && a.type === b.type)

// PATCH replaces whole collections. A foreign API or permission needs human review.
export function changes(props: Registration, live: Apps.GetApplicationResponse) {
  if (live.signInAudience !== props.audience) {
    return Result.fail(new RegistrationConflict({ app: props.displayName, reason: "audience" }))
  }
  const access = live.requiredResourceAccess ?? []
  const current = access.flatMap(resource => resource.resourceAccess ?? [])
  if (access.some(resource => resource.resourceAppId !== graphId) || missing(current, props.access).length) {
    return Result.fail(new RegistrationConflict({ app: props.displayName, reason: "permissions" }))
  }

  const desired = manifest(props)
  const patch: Patch = {}
  if (live.displayName !== desired.displayName) patch.displayName = desired.displayName
  if (live.isFallbackPublicClient !== desired.isFallbackPublicClient) patch.isFallbackPublicClient = desired.isFallbackPublicClient
  if (live.api?.requestedAccessTokenVersion !== desired.api.requestedAccessTokenVersion) patch.api = desired.api
  if (missing(props.access, current).length) patch.requiredResourceAccess = desired.requiredResourceAccess
  return Result.succeed(patch)
}
