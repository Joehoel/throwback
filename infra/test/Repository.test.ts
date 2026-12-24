import { expect, it } from "@effect/vitest"
import { ConfigProvider, Effect, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { GitHubBootstrap } from "../GitHubBootstrap.ts"
import { TenantId } from "../Clients.ts"
import { guid } from "./graph.ts"

const resolve = (policy: object, name = "test") => GitHubBootstrap.prepare("example/test", Schema.decodeSync(TenantId)(guid(5))).pipe(
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ GITHUB_TOKEN: "test" }))),
  Effect.provideService(FetchHttpClient.Fetch, (async (url, init) => {
    const request = new Request(url, init)
    const endpoint = new URL(request.url)
    expect(endpoint.origin).toBe("https://api.github.com")
    expect(request.method).toBe("GET")
    if (endpoint.pathname === "/user") return Response.json({ login: "reviewer" })
    if (endpoint.pathname.endsWith("/oidc/customization/sub")) return Response.json(policy)
    return Response.json({ id: 2, owner: { login: "example", id: 1 }, full_name: "example/" + name, name })
  }) as typeof fetch),
  Effect.provide(FetchHttpClient.layer),
)

it.live("pins OIDC to the fork's actual default subject and the authenticated GitHub reviewer", () => Effect.gen(function* () {
  const subject = "repo:example@1/test@2"
  expect((yield* resolve({ use_default: true })).repo.subject).toBe("repo:example/test")
  expect((yield* resolve({ use_default: true, use_immutable_subject: true })).repo.subject).toBe(subject)
  const { repo } = yield* resolve({ use_default: true, sub_claim_prefix: subject })
  expect(repo).toEqual({ subject, reviewer: "reviewer", owner: "example", repository: "test", id: 2 })
  for (const invalid of [
    resolve({ use_default: false }), resolve({ use_default: true, sub_claim_prefix: "repo:other/test" }),
    resolve({ use_default: true }, "renamed"),
  ]) expect((yield* Effect.flip(invalid))._tag).toBe("Entra.UnsafeDeployment")
}))
