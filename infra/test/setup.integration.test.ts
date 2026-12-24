import { expect, it } from "@effect/vitest"
import { layer as alchemistLayer } from "alchemy/Alchemist"
import { Interaction, type SelectOptions, makeNonInteractive } from "alchemy/Interaction"
import { String as Str, Effect, Exit, FileSystem } from "effect"
import { TestConsole } from "effect/testing"

import { report } from "../Runtime.ts"
import { setup } from "../setup.ts"
import { guid, settings, http, missing, ok } from "./graph.ts"

it.layer(alchemistLayer(), { buildPerTest: true })("setup", (it) => {
  it.effect(
    "uses only distinct public IDs locally and restores the checked-in defaults without cloud requests",
    () => {
      let requests = 0

      return Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const dir = yield* fs.makeTempDirectoryScoped()
        const file = dir + "/throwback.local.properties"

        const configure = (mcp: string) =>
          setup({ args: ["--local"], directory: dir }).pipe(
            settings({
              GITHUB_TOKEN: "do-not-export",
              THROWBACK_MCP_CLIENT_ID: mcp,
              THROWBACK_TV_CLIENT_ID: guid(1),
            }),
          )

        yield* configure(guid(2))

        yield* Effect.flip(configure(guid(1)))

        yield* Effect.flip(configure("not-a-guid"))

        yield* Effect.flip(configure("0BB9B8C8-A9E6-475D-B44F-74521E46AAF1"))

        yield* Effect.flip(setup({ args: ["--local", "--official"], directory: dir }))

        yield* Effect.flip(setup({ args: ["--unknown"], directory: dir }))

        yield* Effect.flip(setup({ args: ["--official", "--official"], directory: dir }))

        yield* Effect.flip(setup({ args: ["--no-local"], directory: dir }))

        const contents = yield* fs.readFileString(file)

        expect(contents).toBe(`THROWBACK_TV_CLIENT_ID=${guid(1)}\nTHROWBACK_MCP_CLIENT_ID=${guid(2)}\n`)

        yield* setup({ args: ["--official"], directory: dir })

        const exists = yield* fs.exists(file)

        expect(exists).toBe(false)
        expect(requests).toBe(0)
      }).pipe(
        http(() => {
          requests++

          return missing()
        }),
      )
    },
  )

  it.effect("help and reset work even with a malformed local file and no credentials", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const dir = yield* fs.makeTempDirectoryScoped()
      const file = dir + "/throwback.local.properties"

      yield* fs.writeFileString(file, "THROWBACK_TV_CLIENT_ID=broken")

      yield* setup({ args: ["--help"], directory: dir })

      const original = yield* fs.readFileString(file)

      expect(original).toContain("broken")

      yield* Effect.flip(setup({ args: ["--local"], directory: dir }))

      yield* setup({ args: ["--official"], directory: dir })

      const exists = yield* fs.exists(file)

      expect(exists).toBe(false)
    }).pipe(settings({})),
  )

  it.effect("previews an existing TV and new MCP, writes only after confirmation and saves both IDs", () => {
    const ui = makeNonInteractive()
    const writes: Array<string> = []
    const origins = new Set<string>()
    let desktop: object | undefined
    const answers = [guid(1), "", "fork", guid(7), guid(8)]
    const inputs = [...answers, ...answers]
    const approvals = [false, false, false, true]

    const interactive = {
      ...ui,
      browserLogin: (options) => options.manualCode!.exchange("code"),
      prompt: {
        ...ui.prompt,
        confirm: () => Effect.succeed(approvals.shift()!),
        select: <A>(choice: SelectOptions<A>) => Effect.succeed(choice.options[0].value),
        text: () => Effect.succeed(inputs.shift()!),
      },
      terminal: { ...ui.terminal, input: true },
    } satisfies Interaction["Service"]

    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const dir = yield* fs.makeTempDirectoryScoped()
      const file = dir + "/throwback.local.properties"

      yield* setup({ args: [], directory: dir })

      const exists = yield* fs.exists(file)

      expect(exists).toBe(false)
      expect(writes).toEqual([])

      yield* setup({ args: [], directory: dir })

      expect(inputs).toEqual([])
      expect(approvals).toEqual([])
      expect([...origins]).toEqual(["https://graph.microsoft.com"])
      expect(writes.sort()).toEqual(["/applications(uniqueName='fork-mcp')", "/applications/" + guid(3)])

      const contents = yield* fs.readFileString(file)

      expect(contents).toBe(`THROWBACK_TV_CLIENT_ID=${guid(1)}\nTHROWBACK_MCP_CLIENT_ID=${guid(2)}\n`)
    }).pipe(
      Effect.provideService(Interaction, interactive),
      http((request) => {
        const url = new URL(request.url)

        if (url.host === "login.microsoftonline.com") {
          return Response.json({
            access_token: "test",
            expires_in: 3600,
            refresh_token: "private",
            scope: "Application.ReadWrite.All",
          })
        }

        origins.add(url.origin)

        const path = decodeURIComponent(Str.slice(url.pathname, 5))

        if (request.method === "GET") {
          if (Str.includes(path, guid(1))) {
            return Response.json({
              appId: guid(1),
              id: guid(3),
              signInAudience: "PersonalMicrosoftAccount",
            })
          }

          return desktop !== undefined ? Response.json(desktop) : missing()
        }

        writes.push(path)

        if (Str.includes(path, "uniqueName")) {
          return request.json().then((body) => {
            desktop = { ...body, appId: guid(2), id: guid(5) }

            return ok()
          })
        }

        return ok()
      }),
    )
  })
})

it.layer(TestConsole.layer)((it) =>
  it.effect("reports once without leaking SDK errors or trusting forged tags", () =>
    Effect.gen(function* () {
      for (const _tag of ["secret-response", "Auth.AccessDenied", "Entra.UnsafeDeployment"]) {
        const result = yield* Effect.fail({ _tag, message: "Authorization: Bearer private-token" }).pipe(
          Effect.tapCause(report),
          Effect.exit,
        )

        expect(Exit.isFailure(result)).toBe(true)
      }

      const errors = yield* TestConsole.errorLines

      expect(errors).toHaveLength(3)

      for (const error of errors) {
        expect(error).toBe("Operation failed. Check configuration, tenant, access and connectivity.")
      }
    }),
  ),
)
