import { expect, it } from "@effect/vitest"
import { AlchemyContext } from "alchemy/AlchemyContext"
import * as UI from "alchemy/Interaction"
import { ConfigProvider, Effect, FileSystem, Option, Schema } from "effect"
import { Clients, TenantId } from "../Clients.ts"
import { GitHubBootstrap } from "../GitHubBootstrap.ts"
import { credentials, guid, missing, withGraph } from "./graph.ts"

const tenantId = Schema.decodeSync(TenantId)(guid(5))
const clients = Schema.decodeSync(Clients)({ tv: guid(1), mcp: guid(2) })

const preview = (policy: object, name = "test") => Effect.gen(function* () {
  const { configure } = yield* GitHubBootstrap.prepare("example/test", tenantId)
  const fs = yield* FileSystem.FileSystem
  const dotAlchemy = yield* fs.makeTempDirectoryScoped()
  const ui = UI.makeNonInteractive()
  const messages: string[] = []
  const result = yield* configure(clients).pipe(
    Effect.provide(credentials),
    Effect.provideService(AlchemyContext, { dotAlchemy, dev: false, adopt: false }),
    Effect.provideService(UI.Interaction, {
      ...ui, prompt: {
        ...ui.prompt, confirm: ({ message }) => Effect.sync(() => { messages.push(message); return false }),
      },
    }),
  )
  expect(result).toEqual(Option.none())
  expect(messages).toHaveLength(1)
  return messages[0]
}).pipe(
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ GITHUB_TOKEN: "test" }))),
  withGraph(method => {
    expect(method).toBe("GET")
    return missing()
  }, (method, path) => {
    expect(method).toBe("GET")
    if (path === "/user") return Response.json({ login: "reviewer" })
    if (path.endsWith("/oidc/customization/sub")) return Response.json(policy)
    return Response.json({ id: 2, owner: { login: "example", id: 1 }, full_name: "example/" + name, name })
  }),
)

it.effect("shows the fork's actual subject and reviewer before a separate bootstrap approval", () =>
  Effect.gen(function* () {
    const subject = "repo:example@1/test@2"
    expect(yield* preview({ use_default: true })).toContain("repo:example/test:environment:throwback-infra")
    expect(yield* preview({ use_default: true, use_immutable_subject: true })).toContain(subject)
    const message = yield* preview({ use_default: true, sub_claim_prefix: subject })
    expect(message).toContain(subject)
    expect(message).toContain("@reviewer")
  }))

it.effect("rejects a custom subject, foreign repository or rename before bootstrap", () =>
  Effect.gen(function* () {
    for (const invalid of [
      preview({ use_default: false }), preview({ use_default: true, sub_claim_prefix: "repo:other/test" }),
      preview({ use_default: true }, "renamed"),
    ]) expect((yield* Effect.flip(invalid))._tag).toBe("Entra.UnsafeDeployment")
  }))
