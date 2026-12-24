import { expect, it } from "@effect/vitest"
import { inMemoryState, RemovalPolicy, Stack } from "alchemy"
import { apply as applyStack, plan as planStack } from "alchemy/Alchemist"
import { AlchemyContext } from "alchemy/AlchemyContext"
import { Interaction, makeNonInteractive } from "alchemy/Interaction"
import { Array, String as Str, Effect, FileSystem, Layer, Option } from "effect"

import { ClientId, Clients, ObjectId, TenantId } from "../Clients.ts"
import { DeploymentAccess, accessProvider, ownedBy } from "../entra/DeploymentAccess.ts"
import { GitHubBootstrap } from "../GitHubBootstrap.ts"
import { credentials, guid, settings, missing, ok, withGraph, type Handler } from "./graph.ts"

const subject = "repo:example@1/test@2"
const clients = Clients.make({ mcp: ClientId.make(guid(4)), tv: ClientId.make(guid(3)) })
const target = {
  applicationId: ObjectId.make(guid(1)),
  clients: [clients.tv, clients.mcp],
  environment: "throwback-infra",
  principalId: ObjectId.make(guid(2)),
  subject,
}

function plan(principalId: ObjectId | null = target.principalId) {
  const stack = Stack(
    "Bootstrap",
    {
      providers: accessProvider.pipe(Layer.provideMerge(credentials)),
      state: inMemoryState(),
    },
    Effect.gen(function* () {
      const access = yield* DeploymentAccess("Access", { ...target, principalId }).pipe(
        RemovalPolicy.protect(),
      )
      return { subject: access.subject }
    }),
  )
  return planStack({ operation: "deploy", stack, stage: "test" })
}

function directory() {
  const writes: Array<string> = []
  const owners = new Set<string>()
  const grants: Array<object> = []
  const trusts: Array<object> = []
  const handle: Handler = (method, path, body) => {
    if (method === "POST") {
      writes.push(path)
      if (Str.endsWith(path, "federatedIdentityCredentials")) {
        trusts.push(body)
      }
      if (Str.endsWith(path, "appRoleAssignedTo")) {
        grants.push(body)
      }
      if (Str.endsWith(path, "/owners/$ref")) {
        expect(body["@odata.id"]).toBe("https://graph.microsoft.com/v1.0/directoryObjects/" + guid(2))
        owners.add(Str.split(path, "/")[2])
        return ok()
      }
      return Response.json(body, { status: 201 })
    }
    if (path === "/me") {
      return Response.json({ id: guid(9) })
    }
    if (Str.endsWith(path, "ownedObjects")) {
      return Response.json({ value: Array.map([...owners], (id) => ({ id })) })
    }
    if (Str.startsWith(path, "/applications(")) {
      return Response.json({
        appId: Str.includes(path, guid(3)) ? guid(3) : guid(4),
        id: Str.includes(path, guid(3)) ? guid(5) : guid(6),
        signInAudience: "PersonalMicrosoftAccount",
      })
    }
    if (Str.startsWith(path, "/servicePrincipals(")) {
      return Response.json({ id: guid(7) })
    }
    if (Str.endsWith(path, "/owners")) {
      return Response.json({ value: [] })
    }
    return Response.json({ value: Str.endsWith(path, "appRoleAssignments") ? grants : trusts })
  }
  return { grants, handle, trusts, writes }
}

it.effect("refuses deployment access without a tenant service principal", () =>
  Effect.gen(function* () {
    const { handle, writes } = directory()
    const error = yield* Effect.flip(plan(null)).pipe(withGraph(handle))
    expect(error.message).toContain("Missing deployment service principal")
    expect(writes).toEqual([])
  }),
)

it.effect("only grants ownership of the clients, then the owned-by role and the exact environment", () => {
  const { grants, handle, trusts, writes } = directory()
  return Effect.gen(function* () {
    const first = yield* plan()
    expect(writes).toEqual([])
    yield* applyStack(first)
    yield* plan().pipe(Effect.flatMap(applyStack))
    expect(writes).toEqual([
      `/applications/${guid(5)}/owners/$ref`,
      `/applications/${guid(6)}/owners/$ref`,
      `/servicePrincipals/${guid(7)}/appRoleAssignedTo`,
      `/applications/${guid(1)}/federatedIdentityCredentials`,
    ])
    expect(grants).toEqual([{ appRoleId: ownedBy, principalId: guid(2), resourceId: guid(7) }])
    expect(trusts[0]).toMatchObject({
      audiences: ["api://AzureADTokenExchange"],
      issuer: "https://token.actions.githubusercontent.com",
      subject: subject + ":environment:throwback-infra",
    })
  }).pipe(withGraph(handle))
})

it.effect("rejects malformed or duplicate client object IDs before granting ownership", () =>
  Effect.gen(function* () {
    for (const id of ["", "invalid", guid(6)]) {
      const { handle, writes } = directory()
      const error = yield* Effect.flip(plan()).pipe(
        withGraph((method, path, body, request) =>
          Str.includes(path, guid(3))
            ? Response.json({ appId: guid(3), id, signInAudience: "PersonalMicrosoftAccount" })
            : handle(method, path, body, request),
        ),
      )
      expect(error.message).toContain("separate personal-account clients")
      expect(writes).toEqual([])
    }
  }),
)

it.effect("refuses a credential for another repository before granting access", () => {
  const { handle, trusts, writes } = directory()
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
    yield* plan().pipe(Effect.flatMap(applyStack))
    expect(pending).toBe(false)
    expect(meReads).toBe(2) // One check during planning and one immediately before granting.
    expect(writes).toHaveLength(4)
  }).pipe(
    withGraph((method, path, body, request) => {
      if (path === "/me") {
        meReads++
      }
      if (pending && path === "/servicePrincipals/" + target.principalId + "/owners") {
        pending = false
        return missing()
      }
      return handle(method, path, body, request)
    }),
  )
})

it.live("repairs deleted GitHub protection before restoring federation on a warm bootstrap", () => {
  const { handle, trusts, writes } = directory()
  const variables = new Map<string, string>()
  let branch = false
  let denyVariable = true
  let otherOwner = false
  let deployment: object | undefined
  let sp: object | undefined
  const github: Handler = (method, path, body, request) => {
    expect(request.headers.get("authorization")).toMatch(/github-test$/)
    if (path === "/user") {
      return Response.json({ login: "reviewer" })
    }
    if (Str.endsWith(path, "/oidc/customization/sub")) {
      return Response.json({ use_default: true, use_immutable_subject: true })
    }
    if (path === "/repos/example/test") {
      return Response.json({
        full_name: "example/test",
        id: 2,
        name: "test",
        owner: { id: 1, login: "example" },
      })
    }
    if (path === "/users/reviewer") {
      return Response.json({ id: 11, login: "reviewer" })
    }
    if (Str.endsWith(path, "/throwback-infra") && method === "PUT") {
      expect(body.reviewers).toEqual([{ id: 11, type: "User" }])
      expect(body.deployment_branch_policy).toEqual({
        custom_branch_policies: true,
        protected_branches: false,
      })
      return Response.json({ id: 20, name: "throwback-infra", node_id: "environment" })
    }
    if (Str.endsWith(path, "/deployment-branch-policies")) {
      if (method === "GET") {
        return Response.json({ branch_policies: branch ? [{ id: 13, name: "main", type: "branch" }] : [] })
      }
      expect(body).toEqual({ name: "main", type: "branch" })
      branch = true
      return Response.json({ ...body, id: 13 }, { status: 201 })
    }
    if (method === "GET" && Str.includes(path, "/actions/variables/")) {
      const name = Str.split(path, "/").at(-1)!
      return variables.has(name)
        ? Response.json({ name, value: variables.get(name) })
        : Response.json({ message: "Not Found" }, { status: 404 })
    }
    expect(path).toBe("/repos/example/test/actions/variables")
    expect(trusts).toHaveLength(1)
    if (denyVariable && body.name === "THROWBACK_DEPLOY_CLIENT_ID") {
      return Response.json({ message: "Forbidden" }, { status: 403 })
    }
    if (body.name === "THROWBACK_DEPLOY_SUBJECT") {
      expect(variables.size).toBe(4)
    }
    variables.set(String(body.name), String(body.value))
    return Response.json({}, { status: 201 })
  }
  const graph: Handler = (method, path, body, request) => {
    if (method === "PATCH" || path === "/servicePrincipals") {
      writes.push(path)
    }
    if (Str.includes(path, "uniqueName=")) {
      if (method === "PATCH") {
        deployment = { ...body, appId: guid(10), id: target.applicationId }
      }
      return deployment !== undefined ? Response.json(deployment) : missing()
    }
    if (path === "/servicePrincipals") {
      return Response.json((sp = { id: target.principalId }), { status: 201 })
    }
    if (Str.includes(path, guid(10))) {
      return sp !== undefined ? Response.json(sp) : missing()
    }
    if (method === "POST") {
      expect(branch).toBe(true)
    }
    if (otherOwner && Str.endsWith(path, "/owners")) {
      return Response.json({ value: [{ id: guid(99) }] })
    }
    return handle(method, path, body, request)
  }
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dotAlchemy = yield* fs.makeTempDirectoryScoped()
    const github = yield* GitHubBootstrap.prepare("example/test", TenantId.make(guid(8))).pipe(
      settings({ GITHUB_TOKEN: "github-test" }),
    )
    const ui = makeNonInteractive()
    const apply = (dotAlchemy: string) =>
      github.configure(clients).pipe(
        Effect.provideService(Interaction, {
          ...ui,
          prompt: { ...ui.prompt, confirm: () => Effect.succeed(true) },
        }),
        Effect.provideService(AlchemyContext, { adopt: false, dev: false, dotAlchemy }),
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
    const clean = yield* fs.makeTempDirectoryScoped()
    const recovered = yield* apply(clean)
    expect(Option.getOrThrow(recovered).deployment).toBe(guid(10))
    expect(writes).toEqual([])
    // A cold checkout must recheck owners before repairing an already active repository.
    variables.delete("THROWBACK_TV_CLIENT_ID")
    otherOwner = true
    const unauthorized = yield* fs.makeTempDirectoryScoped()
    yield* Effect.flip(apply(unauthorized))
    expect(variables.has("THROWBACK_TV_CLIENT_ID")).toBe(false)
    expect(writes).toEqual([])
    const files = yield* fs.readDirectory(dotAlchemy, { recursive: true })
    const state = Array.filter(files, (path) => Str.endsWith(path, ".json"))
    expect(state.length).toBeGreaterThan(0)
    for (const path of state) {
      const contents = yield* fs.readFileString(dotAlchemy + "/" + path)
      expect(contents).not.toMatch(/github-test|test-only/)
    }
  }).pipe(withGraph({ github, graph }))
})

it.effect("does not grant deployment access to another owner or a principal with unrelated grants", () =>
  Effect.gen(function* () {
    for (const endpoint of ["/owners", "/ownedObjects", "/appRoleAssignments"]) {
      const { handle, writes } = directory()
      const attempt = yield* plan().pipe(
        Effect.result,
        withGraph((method, path, body, request) =>
          Str.endsWith(path, endpoint)
            ? Response.json({ value: [{ id: guid(99) }] })
            : handle(method, path, body, request),
        ),
      )
      expect(attempt._tag).toBe("Failure")
      expect(writes).toEqual([])
    }
  }),
)

it.live("recovers a lost role-grant response without repeating the POST", () => {
  const { grants, handle, trusts, writes } = directory()
  let lost = false
  return Effect.gen(function* () {
    yield* Effect.flip(plan().pipe(Effect.flatMap(applyStack)))
    expect(grants).toHaveLength(1)
    expect(trusts).toHaveLength(0)
    yield* plan().pipe(Effect.flatMap(applyStack))
    expect(writes).toHaveLength(4)
    expect(trusts).toHaveLength(1)
  }).pipe(
    withGraph((method, path, body, request) => {
      const response = handle(method, path, body, request)
      if (!lost && Str.endsWith(path, "appRoleAssignedTo")) {
        lost = true
        return new Response(null, { status: 503 })
      }
      return response
    }),
  )
})
