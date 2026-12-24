import type { Clients, TenantId } from "./Clients.ts"
import * as GitHub from "@alchemy.run/github"
import * as Actions from "@distilled.cloud/github/actions"
import * as Users from "@distilled.cloud/github/users"
import * as Repos from "@distilled.cloud/github/repos"
import * as Graph from "@distilled.cloud/microsoft/Credentials"
import * as Provider from "alchemy/Provider"
import { RemovalPolicy, Stack, localState } from "alchemy"
import { Effect, Layer } from "effect"
import { SetupError } from "./Errors.ts"
import { Auth } from "./Auth.ts"
import { application, applicationProvider } from "./entra/Application.ts"
import { DeploymentAccess, accessProvider, ownedBy } from "./entra/DeploymentAccess.ts"

export const repository = Effect.fn("GitHub.repository")(function* (slug: string) {
  const [owner, repo] = slug.split("/")
  if (!/^[\w.-]+\/[\w.-]+$/.test(slug)) return yield* new SetupError({ message: "Expected owner/repository." })
  const github = yield* Auth.github
  const [info, policy, reviewer] = yield* Effect.all([
    Repos.get({ owner, repo }), Actions.getCustomOidcSubClaimForRepo({ owner, repo }),
    Users.getAuthenticated({}),
  ]).pipe(Effect.provide(github))
  const name = info.owner.login
  const immutable = `repo:${name}@${info.owner.id}/${info.name}@${info.id}`
  const legacy = `repo:${info.full_name}`
  const subject = policy.sub_claim_prefix ?? (policy.use_immutable_subject ? immutable : legacy)
  if (!policy.use_default || ![immutable, legacy].includes(subject) || info.full_name.toLowerCase() !== slug.toLowerCase()) {
    return yield* new SetupError({ message: "Check the GitHub repository and its OIDC subject settings." })
  }
  return { github, repo: { owner: name, repository: info.name, subject, id: info.id, reviewer: reviewer.login } }
})

export function bootstrap(
  graph: Layer.Layer<Graph.Credentials>, tenantId: TenantId,
  { repo, github }: Effect.Success<ReturnType<typeof repository>>, clients: Clients,
) {
  const { owner, repository, id, subject } = repo
  const scope = { owner, repository }
  const providers = Layer.effect(GitHub.Providers, Provider.collection([GitHub.Environment, GitHub.Variable])).pipe(
    Layer.provide(Layer.merge(GitHub.EnvironmentProvider(), GitHub.VariableProvider())),
  )
  return Stack("ThrowbackBootstrap", {
    state: localState(),
    providers: Layer.mergeAll(providers, applicationProvider, accessProvider)
      .pipe(Layer.provideMerge(Layer.merge(github, graph))),
  }, Effect.gen(function* () {
    const environment = yield* GitHub.Environment("Infrastructure", {
      ...scope, name: "throwback-infra", reviewers: { users: [repo.reviewer] },
      deploymentBranchPolicy: { customBranchPolicies: ["main"] },
    }).pipe(RemovalPolicy.protect())
    const deployment = yield* application("Deployment", {
      target: { uniqueName: `throwback-${id}-actions` }, displayName: `Throwback Actions (${owner}/${repository})`,
      audience: "AzureADMyOrg", access: [{ type: "Role", id: ownedBy }],
    })
    const trust = yield* DeploymentAccess("Access", {
      applicationId: deployment.objectId, principalId: deployment.principalId,
      clients: [clients.tv, clients.mcp], subject, environment: environment.name,
    }).pipe(RemovalPolicy.protect())
    for (const [name, value] of Object.entries({
      THROWBACK_TENANT_ID: tenantId, THROWBACK_DEPLOY_CLIENT_ID: deployment.appId,
      THROWBACK_TV_CLIENT_ID: clients.tv, THROWBACK_MCP_CLIENT_ID: clients.mcp,
      THROWBACK_DEPLOY_SUBJECT: trust.subject,
    })) {
      yield* GitHub.Variable(name, { ...scope, name, value }).pipe(RemovalPolicy.protect())
    }
    return { deployment: deployment.appId, subject: trust.subject }
  }))
}
