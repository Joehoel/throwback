import { expect, it } from "@effect/vitest"
import { AlchemyContext } from "alchemy/AlchemyContext"
import { Interaction, makeNonInteractive } from "alchemy/Interaction"
import { Array, String as Str, Effect, FileSystem, Option } from "effect"

import { TenantId } from "../entra/Ids.ts"
import { GitHubBootstrap } from "../GitHubBootstrap.ts"
import { clients, directory, subject, target } from "./directory.fixture.ts"
import { type Body, guid, settings, missing, withGraph, type Handler } from "./graph.ts"

it.effect("repairs deleted GitHub protection before restoring federation on a warm bootstrap", () => {
  const { handle, trusts, writes } = directory()
  const variables = new Map<string, string>()
  const protections: Array<Body> = []
  const policies: Array<Body> = []
  const publications: Array<{ method: string; path: string; trusts: number }> = []
  const publishedIds: Array<Map<string, string>> = []
  const protectedAccess = new Set<boolean>()
  const authorizations = new Set<string | null>()
  let branch = false
  let denyVariable = true
  let otherOwner = false
  let deployment: object | undefined
  let sp: object | undefined

  const github: Handler = (method, path, body, request) => {
    authorizations.add(request.headers.get("authorization"))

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
      protections.push(body)

      return Response.json({ id: 20, name: "throwback-infra", node_id: "environment" })
    }

    if (Str.endsWith(path, "/deployment-branch-policies")) {
      if (method === "GET") {
        return Response.json({ branch_policies: branch ? [{ id: 13, name: "main", type: "branch" }] : [] })
      }

      policies.push(body)

      branch = true

      return Response.json({ ...body, id: 13 }, { status: 201 })
    }

    if (method === "GET" && Str.includes(path, "/actions/variables/")) {
      const name = Str.split(path, "/").at(-1)!

      return variables.has(name)
        ? Response.json({ name, value: variables.get(name) })
        : Response.json({ message: "Not Found" }, { status: 404 })
    }

    publications.push({ method, path, trusts: trusts.length })

    if (denyVariable && body.name === "THROWBACK_DEPLOY_CLIENT_ID") {
      return Response.json({ message: "Forbidden" }, { status: 403 })
    }

    if (body.name === "THROWBACK_DEPLOY_SUBJECT") {
      publishedIds.push(new Map(variables))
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
      protectedAccess.add(branch)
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

    expect(publishedIds).toEqual([
      new Map([
        ["THROWBACK_DEPLOY_CLIENT_ID", guid(10)],
        ["THROWBACK_TV_CLIENT_ID", clients.tv],
        ["THROWBACK_MCP_CLIENT_ID", clients.mcp],
        ["THROWBACK_TENANT_ID", guid(8)],
      ]),
    ])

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

    variables.delete("THROWBACK_TV_CLIENT_ID")

    otherOwner = true

    const unauthorized = yield* fs.makeTempDirectoryScoped()

    yield* Effect.flip(apply(unauthorized))

    expect(variables.has("THROWBACK_TV_CLIENT_ID")).toBe(false)
    expect(writes).toEqual([])
    expect([...authorizations]).toEqual([expect.stringMatching(/github-test$/)])
    expect(publications.length).toBeGreaterThan(0)

    for (const publication of publications) {
      expect(publication).toEqual({
        method: "POST",
        path: "/repos/example/test/actions/variables",
        trusts: 1,
      })
    }

    expect([...protectedAccess]).toEqual([true])
    expect(protections.length).toBeGreaterThan(0)

    for (const body of protections) {
      expect(body.reviewers).toEqual([{ id: 11, type: "User" }])

      expect(body.deployment_branch_policy).toEqual({
        custom_branch_policies: true,
        protected_branches: false,
      })
    }

    expect(policies).toEqual([
      { name: "main", type: "branch" },
      { name: "main", type: "branch" },
    ])

    const files = yield* fs.readDirectory(dotAlchemy, { recursive: true })
    const state = Array.filter(files, (path) => Str.endsWith(path, ".json"))

    expect(state.length).toBeGreaterThan(0)

    for (const path of state) {
      const contents = yield* fs.readFileString(dotAlchemy + "/" + path)

      expect(contents).not.toMatch(/github-test|test-only/)
    }
  }).pipe(withGraph({ github, graph }))
})
