import { vi } from "vitest"
import { run } from "../alchemy.run.ts"
import { expect, it } from "@effect/vitest"
import * as Alchemist from "alchemy/Alchemist"
import * as UI from "alchemy/Interaction"
import { ConfigProvider, Effect, FileSystem } from "effect"
import { FetchHttpClient } from "effect/http"
import { setup } from "../setup.ts"
import { guid, missing, ok } from "./graph.ts"

it.effect("uses only distinct public IDs locally and restores the checked-in defaults without cloud requests", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dir = yield* fs.makeTempDirectoryScoped()
    const file = dir + "/throwback.local.properties"
    const configure = (mcp: string) => setup(["--local"], dir).pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({
        THROWBACK_TV_CLIENT_ID: guid(1), THROWBACK_MCP_CLIENT_ID: mcp, GITHUB_TOKEN: "do-not-export",
      }))),
    )
    yield* configure(guid(2))
    yield* Effect.flip(configure(guid(1)))
    yield* Effect.flip(configure("not-a-guid"))
    expect(yield* fs.readFileString(file)).toBe(`THROWBACK_TV_CLIENT_ID=${guid(1)}\nTHROWBACK_MCP_CLIENT_ID=${guid(2)}\n`)
    yield* setup(["--official"], dir)
    expect(yield* fs.exists(file)).toBe(false)
  }).pipe(Effect.provideService(FetchHttpClient.Fetch, (async (_input) => missing()) as typeof fetch),
    Effect.provide(Alchemist.layer()), Effect.scoped))

it.effect("previews an existing TV and new MCP, writes only after confirmation and saves both IDs", () => {
  const ui = UI.makeNonInteractive()
  const writes: string[] = []
  let desktop: object | undefined
  let principal: object | undefined
  let confirmed = false
  const interactive = {
    ...ui,
    terminal: { ...ui.terminal, input: true },
    prompt: {
      ...ui.prompt,
      select: <A>(choice: UI.SelectOptions<A>) => Effect.succeed(choice.options[0].value),
      text: ({ message }: UI.TextInputOptions) => Effect.succeed(message.startsWith("TV") ? guid(1) :
        message.startsWith("MCP") ? "" : message.startsWith("Installation") ? "fork" :
          message.startsWith("Tenant") ? guid(7) : guid(8)),
      confirm: ({ message }: UI.ConfirmOptions) => Effect.succeed(confirmed && message.startsWith("Apply")),
    },
    browserLogin: options => options.manualCode!.exchange("code"),
  } satisfies UI.Interaction["Service"]

  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dir = yield* fs.makeTempDirectoryScoped()
    const file = dir + "/throwback.local.properties"
    yield* setup([], dir)
    expect(yield* fs.exists(file)).toBe(false)
    expect(writes).toEqual([])
    confirmed = true
    yield* setup([], dir)
    expect(writes.sort()).toEqual(["/applications(uniqueName='fork-mcp')", "/applications/" + guid(3), "/servicePrincipals"])
    expect(yield* fs.readFileString(file)).toBe(`THROWBACK_TV_CLIENT_ID=${guid(1)}\nTHROWBACK_MCP_CLIENT_ID=${guid(2)}\n`)
  }).pipe(
    Effect.provideService(UI.Interaction, interactive),
    Effect.provideService(FetchHttpClient.Fetch, (async (input, init) => {
      const request = new Request(input, init)
      const url = new URL(request.url)
      if (url.host === "login.microsoftonline.com") return Response.json({
        access_token: "test", refresh_token: "private", scope: "Application.ReadWrite.All", expires_in: 3600,
      })
      expect(url.host).toBe("graph.microsoft.com")
      const path = decodeURIComponent(url.pathname.slice(5))
      if (request.method === "GET") {
        if (path.includes(guid(1))) return Response.json(path.startsWith("/applications") ?
          { appId: guid(1), id: guid(3), signInAudience: "PersonalMicrosoftAccount" } : { id: guid(4) })
        const row = path.startsWith("/applications") ? desktop : principal
        return row ? Response.json(row) : missing()
      }
      writes.push(path)
      if (path === "/servicePrincipals") return Response.json(principal = { id: guid(6) }, { status: 201 })
      if (path.includes("uniqueName")) desktop = { ...await request.json(), appId: guid(2), id: guid(5) }
      return ok()
    }) as typeof fetch),
    Effect.provide(Alchemist.layer()), Effect.scoped,
  )
})

it("keeps SDK errors, bearer tokens and untrusted response tags out of CLI errors", async () => {
  const prior = process.exitCode
  const report = vi.spyOn(console, "error").mockImplementation(() => {})
  try {
    await run(Effect.fail({ _tag: "secret-response", message: "Authorization: Bearer private-token" }))
    expect(process.exitCode).toBe(1)
    expect(report).toHaveBeenCalledOnce()
    expect(JSON.stringify(report.mock.calls)).not.toMatch(/secret-response|private-token/)
  } finally {
    report.mockRestore()
    process.exitCode = prior
  }
})
