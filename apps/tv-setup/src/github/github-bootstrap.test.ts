import { expect, it } from "@effect/vitest"
import { ClientId, TenantId } from "@throwback/entra/ids"
import { guid, settings, missing, withGraph } from "@throwback/entra/testing"
import { AlchemyContext } from "alchemy/AlchemyContext"
import { Interaction, makeNonInteractive } from "alchemy/Interaction"
import { String as Str, Effect, FileSystem, Option } from "effect"

import { Clients } from "../clients.ts"
import { GitHubBootstrap } from "./github-bootstrap.ts"

const tenantId = TenantId.make(guid(5))
const clients = Clients.make({ tv: ClientId.make(guid(1)) })

interface Policy {
  sub_claim_prefix?: string
  use_default: boolean
  use_immutable_subject?: boolean
}

const preview = (policy: Policy, name = "test") =>
  Effect.gen(function* () {
    const { configure } = yield* GitHubBootstrap.prepare("example/test", tenantId)
    const fs = yield* FileSystem.FileSystem
    const dotAlchemy = yield* fs.makeTempDirectoryScoped()
    const ui = makeNonInteractive()
    const messages: Array<string> = []

    const result = yield* configure(clients).pipe(
      Effect.provideService(AlchemyContext, { adopt: false, dev: false, dotAlchemy }),
      Effect.provideService(Interaction, {
        ...ui,
        prompt: {
          ...ui.prompt,
          confirm: ({ message }) =>
            Effect.sync(() => {
              messages.push(message)

              return false
            }),
        },
      }),
    )

    expect(result).toEqual(Option.none())
    expect(messages).toHaveLength(1)

    return messages[0]
  }).pipe(
    settings({ GITHUB_TOKEN: "test" }),
    withGraph({
      github: (method, path) => {
        expect(method).toBe("GET")

        if (path === "/user") {
          return Response.json({ login: "reviewer" })
        }

        if (Str.endsWith(path, "/oidc/customization/sub")) {
          return Response.json(policy)
        }

        return Response.json({
          full_name: "example/" + name,
          id: 2,
          name,
          owner: { id: 1, login: "example" },
        })
      },
      graph: (method) => {
        expect(method).toBe("GET")

        return missing()
      },
    }),
  )

it.effect("shows the fork's actual subject and reviewer before a separate bootstrap approval", () =>
  Effect.gen(function* () {
    const subject = "repo:example@1/test@2"
    const legacy = yield* preview({ use_default: true })

    expect(legacy).toContain("repo:example/test:environment:throwback-infra")

    const immutable = yield* preview({ use_default: true, use_immutable_subject: true })

    expect(immutable).toContain(subject)

    const message = yield* preview({ sub_claim_prefix: subject, use_default: true })

    expect(message).toContain(subject)
    expect(message).toContain("@reviewer")
  }),
)

it.effect("rejects incomplete or nested repository names before reading GitHub credentials", () =>
  Effect.gen(function* () {
    for (const slug of ["/test", "example/", "example/team/repo", "org with spaces/test", "example?x/test"]) {
      const error = yield* Effect.flip(GitHubBootstrap.prepare(slug, tenantId))

      expect(error._tag).toBe("Entra.UnsafeDeployment")
    }
  }).pipe(withGraph(() => missing())),
)

it.effect("rejects a custom subject, foreign repository or rename before bootstrap", () =>
  Effect.gen(function* () {
    for (const invalid of [
      preview({ use_default: false }),
      preview({ sub_claim_prefix: "repo:other/test", use_default: true }),
      preview({ use_default: true }, "renamed"),
    ]) {
      expect((yield* Effect.flip(invalid))._tag).toBe("Entra.UnsafeDeployment")
    }
  }),
)
