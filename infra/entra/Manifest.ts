import type { GetApplicationResponse, ResourceAccess } from "@distilled.cloud/microsoft/graph/applications"
import { Array, Result } from "effect"

import type { ClientId } from "../Clients.ts"
import { RegistrationConflict } from "../Errors.ts"

export const graphId = "00000003-0000-0000-c000-000000000000"

export type Target = { appId: ClientId } | { uniqueName: string }
export interface Registration {
  access: Array<ResourceAccess>
  audience: "PersonalMicrosoftAccount" | "AzureADMyOrg"
  displayName: string
  reservedIds?: Array<string>
  target: Target
}

export function manifest(props: Registration) {
  return {
    api: { requestedAccessTokenVersion: 2 },
    displayName: props.displayName,
    isFallbackPublicClient: props.audience === "PersonalMicrosoftAccount",
    requiredResourceAccess: [{ resourceAccess: props.access, resourceAppId: graphId }],
    signInAudience: props.audience,
  }
}

export type Patch = Partial<ReturnType<typeof manifest>>
const missing = Array.differenceWith<ResourceAccess>((a, b) => a.id === b.id && a.type === b.type)

// PATCH replaces whole collections. A foreign API or permission needs human review.
export const changes = (props: Registration) => (live: GetApplicationResponse) => {
  if (live.signInAudience !== props.audience) {
    return Result.fail(RegistrationConflict.make({ app: props.displayName, reason: "audience" }))
  }
  const access = live.requiredResourceAccess ?? []
  const current = Array.flatMap(access, (resource) => resource.resourceAccess ?? [])
  if (
    Array.some(access, (resource) => resource.resourceAppId !== graphId) ||
    missing(current, props.access).length > 0
  ) {
    return Result.fail(RegistrationConflict.make({ app: props.displayName, reason: "permissions" }))
  }

  const desired = manifest(props)
  const patch: Patch = {}
  if (live.displayName !== desired.displayName) {
    patch.displayName = desired.displayName
  }
  if (live.isFallbackPublicClient !== desired.isFallbackPublicClient) {
    patch.isFallbackPublicClient = desired.isFallbackPublicClient
  }
  if (live.api?.requestedAccessTokenVersion !== desired.api.requestedAccessTokenVersion) {
    patch.api = desired.api
  }
  if (missing(props.access, current).length > 0) {
    patch.requiredResourceAccess = desired.requiredResourceAccess
  }
  return Result.succeed(patch)
}
