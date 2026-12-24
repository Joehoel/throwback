import * as UI from "alchemy/Interaction"
import { Clients, ObjectId, TenantId } from "../Clients.ts"
import { GitHubBootstrap } from "../GitHubBootstrap.ts"
import { AlchemyContext } from "alchemy/AlchemyContext"
import { expect, it } from "@effect/vitest"
import { inMemoryState, RemovalPolicy, Stack } from "alchemy"
import * as Alchemist from "alchemy/Alchemist"
import { ConfigProvider, Effect, FileSystem, Layer, Option, Schema } from "effect"
import { DeploymentAccess, accessProvider, ownedBy } from "../entra/DeploymentAccess.ts"
import { credentials, guid, missing, ok, withGraph, type Handler } from "./graph.ts"

const subject = "repo:example@1/test@2"
const clients = Schema.decodeSync(Clients)({ tv: guid(3), mcp: guid(4) })
const target = {
  applicationId: Schema.decodeSync(ObjectId)(guid(1)), principalId: Schema.decodeSync(ObjectId)(guid(2)),
  clients: [clients.tv, clients.mcp], subject, environment: "throwback-infra",
}

function plan(principalId: ObjectId | null = target.principalId) {
  const stack = Stack("Bootstrap", {
    state: inMemoryState(), providers: accessProvider.pipe(Layer.provideMerge(credentials)),
  }, Effect.gen(function* () {
    const access = yield* DeploymentAccess("Access", { ...target, principalId }).pipe(RemovalPolicy.protect())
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
      appId: path.includes(guid(3)) ? guid(3) : guid(4),
      id: path.includes(guid(3)) ? guid(5) : guid(6), signInAudience: "PersonalMicrosoftAccount",
    })
    if (path.startsWith("/servicePrincipals(")) return Response.json({ id: guid(7) })
    if (path.endsWith("/owners")) return Response.json({ value: [] })
    return Response.json({ value: path.endsWith("appRoleAssignments") ? grants : trusts })
  }
  return { writes, handle, grants, trusts }
}

it.effect("refuses deployment access without a tenant service principal", () =>
  Effect.gen(function* () {
    const { handle, writes } = directory()
    const error = yield* Effect.flip(plan(null)).pipe(withGraph(handle))
    expect(error.message).toContain("Missing deployment service principal")
    expect(writes).toEqual([])
  }))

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

it.effect("rejects malformed or duplicate client object IDs before granting ownership", () =>
  Effect.gen(function* () {
    for (const id of ["", "invalid", guid(6)]) {
      const { handle, writes } = directory()
      const error = yield* Effect.flip(plan()).pipe(withGraph((method, path, body, request) =>
        path.includes(guid(3)) ? Response.json({ id, appId: guid(3), signInAudience: "PersonalMicrosoftAccount" })
          : handle(method, path, body, request)))
      expect(error.message).toContain("separate personal-account clients")
      expect(writes).toEqual([])
    }
  }))

it.effect("refuses a credential for another repository before granting access", () => {
  const { handle, writes, trusts } = directory()
  trusts.push({ name: "throwback-actions", subject: "repo:someone/else" })
  return Effect.gen(function* () {
    expect((yield* Effect.flip(plan())).message).toContain("conflicting")
    expect(writes).toEqual([])
  }).pipe(withGraph(handle))
})

it.live("retries a newly created principal before granting permissions", () => {
  const { handle, writes } = directory()
  let pending = true
  let meReads = 0
  return Effect.gen(function* () {
    yield* Alchemist.apply(yield* plan())
    expect(pending).toBe(false)
    expect(meReads).toBe(2) // One check during planning and one immediately before granting.
    expect(writes).toHaveLength(4)
  }).pipe(withGraph((method, path, body, request) => {
    if (path === "/me") meReads++
    if (pending && path === "/servicePrincipals/" + target.principalId + "/owners") {
      pending = false
      return missing()
    }
    return handle(method, path, body, request)
  }))
})

it.live("repairs deleted GitHub protection before restoring federation on a warm bootstrap", () => {
  const { handle, writes, trusts } = directory()
  const variables = new Map<string, string>()
  let branch = false
  let denyVariable = true
  let otherOwner = false
  let deployment: object | undefined
  let sp: object | undefined
  const github: Handler = (method, path, body, request) => {
    expect(request.headers.get("authorization")).toMatch(/github-test$/)
    if (path === "/user") return Response.json({ login: "reviewer" })
    if (path.endsWith("/oidc/customization/sub")) return Response.json({ use_default: true, use_immutable_subject: true })
    if (path === "/repos/example/test") return Response.json({
      id: 2, owner: { login: "example", id: 1 }, full_name: "example/test", name: "test",
    })
    if (path === "/users/reviewer") return Response.json({ id: 11, login: "reviewer" })
    if (path.endsWith("/throwback-infra") && method === "PUT") {
      expect(body.reviewers).toEqual([{ type: "User", id: 11 }])
      expect(body.deployment_branch_policy).toEqual({ custom_branch_policies: true, protected_branches: false })
      return Response.json({ id: 20, name: "throwback-infra", node_id: "environment" })
    }
    if (path.endsWith("/deployment-branch-policies")) {
      if (method === "GET") return Response.json({ branch_policies: branch ? [{ name: "main", type: "branch", id: 13 }] : [] })
      expect(body).toEqual({ name: "main", type: "branch" })
      branch = true
      return Response.json({ ...body, id: 13 }, { status: 201 })
    }
    if (method === "GET" && path.includes("/actions/variables/")) {
      const name = path.split("/").at(-1)!
      return variables.has(name) ? Response.json({ name, value: variables.get(name) })
        : Response.json({ message: "Not Found" }, { status: 404 })
    }
    expect(path).toBe("/repos/example/test/actions/variables")
    expect(trusts).toHaveLength(1)
    if (denyVariable && body.name === "THROWBACK_DEPLOY_CLIENT_ID") {
      return Response.json({ message: "Forbidden" }, { status: 403 })
    }
    if (body.name === "THROWBACK_DEPLOY_SUBJECT") expect(variables.size).toBe(4)
    variables.set(String(body.name), String(body.value))
    return Response.json({}, { status: 201 })
  }
  const graph: Handler = (method, path, body, request) => {
    if (method === "PATCH" || path === "/servicePrincipals") writes.push(path)
    if (path.includes("uniqueName=")) {
      if (method === "PATCH") deployment = { ...body, id: target.applicationId, appId: guid(10) }
      return deployment ? Response.json(deployment) : missing()
    }
    if (path === "/servicePrincipals") return Response.json(sp = { id: target.principalId }, { status: 201 })
    if (path.includes(guid(10))) return sp ? Response.json(sp) : missing()
    if (method === "POST") expect(branch).toBe(true)
    if (otherOwner && path.endsWith("/owners")) return Response.json({ value: [{ id: guid(99) }] })
    return handle(method, path, body, request)
  }
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dotAlchemy = yield* fs.makeTempDirectoryScoped()
    const github = yield* GitHubBootstrap.prepare("example/test", Schema.decodeSync(TenantId)(guid(8))).pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ GITHUB_TOKEN: "github-test" }))),
    )
    const ui = UI.makeNonInteractive()
    const apply = (dotAlchemy: string) => github.configure(clients).pipe(
      Effect.provide(credentials),
      Effect.provideService(UI.Interaction, { ...ui, prompt: { ...ui.prompt, confirm: () => Effect.succeed(true) } }),
      Effect.provideService(AlchemyContext, { dotAlchemy, dev: false, adopt: false }),
    )
    yield* Effect.flip(apply(dotAlchemy))
    expect(variables.has("THROWBACK_DEPLOY_SUBJECT")).toBe(false)
    denyVariable = false
    yield* apply(dotAlchemy)
    expect(variables.size).toBe(5)
    expect(variables.get("THROWBACK_DEPLOY_SUBJECT")).toBe(subject + ":environment:throwback-infra")
    branch = false
    variables.delete("THROWBACK_DEPLOY_CLIENT_ID")
    trusts.length = 0
    writes.length = 0
    yield* apply(dotAlchemy)
    expect(branch).toBe(true)
    expect(variables.get("THROWBACK_DEPLOY_CLIENT_ID")).toBe(guid(10))
    expect(writes).toEqual([`/applications/${target.applicationId}/federatedIdentityCredentials`])
    writes.length = 0
    const recovered = yield* apply(yield* fs.makeTempDirectoryScoped())
    expect(Option.getOrThrow(recovered).deployment).toBe(guid(10))
    expect(writes).toEqual([])
    // A cold checkout must recheck owners before repairing an already active repository.
    variables.delete("THROWBACK_TV_CLIENT_ID")
    otherOwner = true
    yield* Effect.flip(apply(yield* fs.makeTempDirectoryScoped()))
    expect(variables.has("THROWBACK_TV_CLIENT_ID")).toBe(false)
    expect(writes).toEqual([])
    const files = yield* fs.readDirectory(dotAlchemy, { recursive: true })
    const state = files.filter(path => path.endsWith(".json"))
    expect(state.length).toBeGreaterThan(0)
    for (const path of state) expect(yield* fs.readFileString(dotAlchemy + "/" + path)).not.toMatch(/github-test|test-only/)
  }).pipe(withGraph(graph, github))
})

it.effect("does not grant deployment access to another owner or a principal with unrelated grants", () =>
  Effect.gen(function* () {
    for (const endpoint of ["/owners", "/ownedObjects", "/appRoleAssignments"]) {
      const { handle, writes } = directory()
      const attempt = yield* plan().pipe(Effect.result, withGraph((method, path, body, request) =>
        path.endsWith(endpoint) ? Response.json({ value: [{ id: guid(99) }] }) : handle(method, path, body, request)))
      expect(attempt._tag).toBe("Failure")
      expect(writes).toEqual([])
    }
  }))

it.live("recovers a lost role-grant response without repeating the POST", () => {
  const { handle, writes, grants, trusts } = directory()
  let lost = false
  return Effect.gen(function* () {
    yield* Effect.flip(Alchemist.apply(yield* plan()))
    expect(grants).toHaveLength(1)
    expect(trusts).toHaveLength(0)
    yield* Alchemist.apply(yield* plan())
    expect(writes).toHaveLength(4)
    expect(trusts).toHaveLength(1)
  }).pipe(withGraph((method, path, body, request) => {
    const response = handle(method, path, body, request)
    if (!lost && path.endsWith("appRoleAssignedTo")) {
      lost = true
      return new Response(null, { status: 503 })
    }
    return response
  }))
})
