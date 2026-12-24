import { bootstrap } from "../bootstrap.ts"
import { expect, it } from "@effect/vitest"
import { inMemoryState, RemovalPolicy, Stack } from "alchemy"
import * as Alchemist from "alchemy/Alchemist"
import { TestClock } from "effect/testing"
import { Effect, Fiber, Layer, Redacted } from "effect"
import { DeploymentAccess, accessProvider, ownedBy } from "../entra/DeploymentAccess.ts"
import { credentials, guid, missing, ok, withGraph, type Handler } from "./graph.ts"

const subject = "repo:example@1/test@2"
const target = { applicationId: guid(1), principalId: guid(2), clients: [guid(3), guid(4)], subject, environment: "throwback-infra" }

function plan() {
  const stack = Stack("Bootstrap", {
    state: inMemoryState(), providers: accessProvider.pipe(Layer.provideMerge(credentials)),
  }, Effect.gen(function* () {
    const access = yield* DeploymentAccess("Access", target).pipe(RemovalPolicy.protect())
    return { subject: access.subject }
  }))
  return Alchemist.plan({ stack, stage: "test", operation: "deploy" })
}

function directory() {
  const writes: string[] = []
  const owners = new Set<string>()
  const grants: object[] = []
  const trusts: object[] = []
  const handle: Handler = (method, path, body) => {
    if (method === "POST") {
      writes.push(path)
      if (path.endsWith("federatedIdentityCredentials")) trusts.push(body)
      if (path.endsWith("appRoleAssignedTo")) grants.push(body)
      if (path.endsWith("/owners/$ref")) {
        expect(body["@odata.id"]).toBe("https://graph.microsoft.com/v1.0/directoryObjects/" + guid(2))
        owners.add(path.split("/")[2])
        return ok()
      }
      return Response.json(body, { status: 201 })
    }
    if (path === "/me") return Response.json({ id: guid(9) })
    if (path.endsWith("ownedObjects")) return Response.json({ value: [...owners].map(id => ({ id })) })
    if (path.startsWith("/applications(")) return Response.json({
      id: path.includes(guid(3)) ? guid(5) : guid(6), signInAudience: "PersonalMicrosoftAccount",
    })
    if (path.startsWith("/servicePrincipals(")) return Response.json({ id: guid(7) })
    if (path.endsWith("/owners")) return Response.json({ value: [] })
    return Response.json({ value: path.endsWith("appRoleAssignments") ? grants : trusts })
  }
  return { writes, handle, grants, trusts }
}

it.effect("only grants ownership of the clients, then the owned-by role and the exact environment", () => {
  const { handle, writes, grants, trusts } = directory()
  return Effect.gen(function* () {
    const first = yield* plan()
    expect(writes).toEqual([])
    yield* Alchemist.apply(first)
    yield* Alchemist.apply(yield* plan())
    expect(writes).toEqual([
      `/applications/${guid(5)}/owners/$ref`, `/applications/${guid(6)}/owners/$ref`,
      `/servicePrincipals/${guid(7)}/appRoleAssignedTo`, `/applications/${guid(1)}/federatedIdentityCredentials`,
    ])
    expect(grants).toEqual([{ principalId: guid(2), resourceId: guid(7), appRoleId: ownedBy }])
    expect(trusts[0]).toMatchObject({
      issuer: "https://token.actions.githubusercontent.com", subject: subject + ":environment:throwback-infra",
      audiences: ["api://AzureADTokenExchange"],
    })
  }).pipe(withGraph(handle))
})

it.effect("refuses a credential for another repository before granting access", () => {
  const { handle, writes, trusts } = directory()
  trusts.push({ name: "throwback-actions", subject: "repo:someone/else" })
  return Effect.gen(function* () {
    expect((yield* Effect.flip(plan())).message).toContain("conflicting")
    expect(writes).toEqual([])
  }).pipe(withGraph(handle))
})

it.effect("plans the bootstrap with a protected environment, access and non-secret variables", () =>
  Effect.gen(function* () {
    const stack = bootstrap(Redacted.make("test"), guid(8), {
      owner: "example", repository: "test", subject, id: 2, reviewer: "test", token: Redacted.make("github"),
    }, { tv: guid(3), mcp: guid(4) })
    const preview = yield* Alchemist.plan({ stack, stage: "offline-test", operation: "deploy" })
    expect(preview.resources.map(row => row.logicalId).sort()).toEqual([
      "Access", "Deployment", "Infrastructure", "THROWBACK_TENANT_ID", "THROWBACK_DEPLOY_CLIENT_ID",
      "THROWBACK_TV_CLIENT_ID", "THROWBACK_MCP_CLIENT_ID", "THROWBACK_DEPLOY_SUBJECT",
    ].sort())
  }).pipe(withGraph((method) => {
    expect(method).toBe("GET")
    return missing()
  })))

it.effect("retries a newly created principal before granting permissions", () => {
  const { handle, writes } = directory()
  let pending = true
  return Effect.gen(function* () {
    const run = yield* Effect.forkChild(Effect.flatMap(plan(), Alchemist.apply))
    yield* TestClock.adjust("1 second")
    yield* Fiber.join(run)
    expect(pending).toBe(false)
    expect(writes).toHaveLength(4)
  }).pipe(withGraph((method, path, body, request) => {
    if (pending && path === "/servicePrincipals/" + target.principalId + "/owners") {
      pending = false
      return missing()
    }
    return handle(method, path, body, request)
  }))
})
