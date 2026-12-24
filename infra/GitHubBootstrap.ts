import type { Clients, TenantId } from "./Clients.ts"
import * as GitHub from "@alchemy.run/github"
import * as Actions from "@distilled.cloud/github/actions"
import * as Users from "@distilled.cloud/github/users"
import * as Repos from "@distilled.cloud/github/repos"
import * as Graph from "@distilled.cloud/microsoft/Credentials"
import * as Output from "alchemy/Output"
import * as Provider from "alchemy/Provider"
import { RemovalPolicy, Stack, localState } from "alchemy"
import { Effect, Layer } from "effect"
import { UnsafeDeployment } from "./Errors.ts"
import { Deployment } from "./Deployment.ts"
import { Auth } from "./Auth.ts"
import { application, applicationProvider } from "./entra/Application.ts"
import { DeploymentAccess, accessProvider, ownedBy } from "./entra/DeploymentAccess.ts"

const environmentName = "throwback-infra"
const branch = "main"

const repository = Effect.fn("GitHub.repository")(function* (slug: string) {
  const [owner, repo] = slug.split("/")
  if (!/^[\w.-]+\/[\w.-]+$/.test(slug)) return yield* new UnsafeDeployment({ message: "Expected owner/repository." })
  const github = yield* Auth.github
  const [info, policy, reviewer] = yield* Effect.all([
    Repos.get({ owner, repo }), Actions.getCustomOidcSubClaimForRepo({ owner, repo }),
    Users.getAuthenticated({}),
  ], { concurrency: "unbounded" }).pipe(Effect.provide(github))
  const name = info.owner.login
  const immutable = `repo:${name}@${info.owner.id}/${info.name}@${info.id}`
  const legacy = `repo:${info.full_name}`
  const subject = policy.sub_claim_prefix ?? (policy.use_immutable_subject ? immutable : legacy)
  if (!policy.use_default || ![immutable, legacy].includes(subject) || info.full_name.toLowerCase() !== slug.toLowerCase()) {
    return yield* new UnsafeDeployment({ message: "Check the GitHub repository and its OIDC subject settings." })
  }
  return { github, repo: { owner: name, repository: info.name, subject, id: info.id, reviewer: reviewer.login } }
})

function bootstrap(
  graph: Layer.Layer<Graph.Credentials>, tenantId: TenantId,
  { repo, github }: Effect.Success<ReturnType<typeof repository>>, clients: Clients,
) {
  const { owner, repository, id, subject } = repo
  const scope = { owner, repository }
  const providers = Layer.effect(GitHub.Providers, Provider.collection([GitHub.Environment, GitHub.Variable])).pipe(
    Layer.provide([GitHub.EnvironmentProvider(), GitHub.VariableProvider()]),
  )
  return Stack("ThrowbackBootstrap", {
    state: localState(),
    providers: Layer.mergeAll(providers, applicationProvider, accessProvider)
      .pipe(Layer.provideMerge([github, graph])),
  }, Effect.gen(function* () {
    const environment = yield* GitHub.Environment("Infrastructure", {
      ...scope, name: environmentName, reviewers: { users: [repo.reviewer] },
      deploymentBranchPolicy: { customBranchPolicies: [branch] },
    })
    const deployment = yield* application("Deployment", {
      target: { uniqueName: `throwback-${id}-actions` }, displayName: `Throwback Actions (${owner}/${repository})`,
      audience: "AzureADMyOrg", access: [{ type: "Role", id: ownedBy }],
    })
    const trust = yield* DeploymentAccess("Access", {
      applicationId: deployment.objectId, principalId: deployment.principalId,
      clients: [clients.tv, clients.mcp], subject, environment: environment.name,
    })
    // A previous bootstrap may already be active. Wait for access before publishing any IDs.
    const approved = Output.all(trust.subject, deployment.appId).pipe(
      Output.map(([, deploymentId]) => ({ tenantId, deploymentId, ...clients })),
    )
    const ids = yield* GitHub.Variables({
      ...scope,
      variables: {
        THROWBACK_TENANT_ID: approved.tenantId, THROWBACK_DEPLOY_CLIENT_ID: approved.deploymentId,
        THROWBACK_TV_CLIENT_ID: approved.tv, THROWBACK_MCP_CLIENT_ID: approved.mcp,
      },
    })
    // The workflow activates only after the trust and all four public IDs are ready.
    const ready = Output.all(trust.subject, ...ids.map(id => id.updatedAt)).pipe(Output.map(([subject]) => subject))
    const name = "THROWBACK_DEPLOY_SUBJECT"
    yield* GitHub.Variable(name, { ...scope, name, value: ready })
    return { deployment: deployment.appId, subject: trust.subject }
  }).pipe(RemovalPolicy.protect()))
}

export const prepare = Effect.fn("GitHubBootstrap.prepare")(function* (slug: string, tenantId: TenantId) {
  const resolved = yield* repository(slug)
  const { repo } = resolved
  const configure = Effect.fn("GitHubBootstrap.configure")(function* (clients: Clients) {
    const graph = Layer.succeed(Graph.Credentials, yield* Graph.Credentials)
    return yield* Deployment.execute(bootstrap(graph, tenantId, resolved, clients), {
      _tag: "Bootstrap", stage: `${tenantId}-${repo.id}`,
      message: `${repo.subject}:environment:${environmentName} · ${branch} · reviewer @${repo.reviewer}\n` +
        "Configure this environment, grant Application.ReadWrite.OwnedBy and enable deployments?",
    })
  })
  return { repo, configure }
})

export * as GitHubBootstrap from "./GitHubBootstrap.ts"
