import type { GetApplicationResponse, ResourceAccess } from "@distilled.cloud/microsoft/graph/applications"
import { Array, Result } from "effect"

import { RegistrationConflict } from "./errors.ts"
import { Graph } from "./graph.ts"
import type { ClientId } from "./ids.ts"

export type Target = { appId: ClientId } | { uniqueName: string }

export interface Registration {
  access: Array<ResourceAccess>
  audience: "PersonalMicrosoftAccount" | "AzureADMyOrg"
  displayName: string
  target: Target
  webRedirect?: string
}

export function manifest(props: Registration) {
  return {
    api: { requestedAccessTokenVersion: 2 },
    displayName: props.displayName,
    isFallbackPublicClient: props.audience === "PersonalMicrosoftAccount" && props.webRedirect === undefined,
    requiredResourceAccess: [{ resourceAccess: props.access, resourceAppId: Graph.appId }],
    signInAudience: props.audience,
    ...(props.webRedirect !== undefined ? { web: { redirectUris: [props.webRedirect] } } : null),
  }
}

export type Patch = Partial<ReturnType<typeof manifest>>

const missing = Array.differenceWith<ResourceAccess>((a, b) => a.id === b.id && a.type === b.type)

export const changes = (props: Registration) => (live: GetApplicationResponse) => {
  if (live.signInAudience !== props.audience) {
    return Result.fail(RegistrationConflict.make({ app: props.displayName, reason: "audience" }))
  }

  const access = live.requiredResourceAccess ?? []
  const current = Array.flatMap(access, (resource) => resource.resourceAccess ?? [])

  if (
    Array.some(access, (resource) => resource.resourceAppId !== Graph.appId) ||
    missing(current, props.access).length > 0
  ) {
    return Result.fail(RegistrationConflict.make({ app: props.displayName, reason: "permissions" }))
  }

  const desired = manifest(props)
  const redirects = live.web?.redirectUris ?? []
  const patch: Patch = {}

  if (desired.isFallbackPublicClient && redirects.length > 0) {
    return Result.fail(RegistrationConflict.make({ app: props.displayName, reason: "redirect" }))
  }

  if (desired.web !== undefined) {
    if (
      Array.some(redirects, (uri) => uri !== props.webRedirect) ||
      (live.spa?.redirectUris?.length ?? 0) > 0 ||
      (live.publicClient?.redirectUris?.length ?? 0) > 0 ||
      live.web?.implicitGrantSettings?.enableAccessTokenIssuance === true ||
      live.web?.implicitGrantSettings?.enableIdTokenIssuance === true
    ) {
      return Result.fail(RegistrationConflict.make({ app: props.displayName, reason: "redirect" }))
    }

    if (redirects.length === 0) {
      patch.web = desired.web
    }
  }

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
