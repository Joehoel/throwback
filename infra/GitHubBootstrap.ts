import {
  Environment,
  EnvironmentProvider,
  Providers as GitHubProviders,
  Variable,
  VariableProvider,
  Variables,
} from "@alchemy.run/github"
import { getCustomOidcSubClaimForRepo } from "@distilled.cloud/github/actions"
import { get as getRepository } from "@distilled.cloud/github/repos"
import { getAuthenticated } from "@distilled.cloud/github/users"
import { Credentials as GraphCredentials } from "@distilled.cloud/microsoft/Credentials"
import { RemovalPolicy, Stack, localState } from "alchemy"
import { all as allOutputs, map as mapOutput } from "alchemy/Output"
import { collection as providerCollection } from "alchemy/Provider"
import { Array, Effect, Layer, String } from "effect"

import { Auth } from "./Auth.ts"
import type { Clients, TenantId } from "./Clients.ts"
import { Deployment } from "./Deployment.ts"
import { Application, applicationProvider } from "./entra/Application.ts"
import { DeploymentAccess, accessProvider, ownedBy } from "./entra/DeploymentAccess.ts"
import { UnsafeDeployment } from "./Errors.ts"

const environmentName = "throwback-infra"
const branch = "main"

const repository = Effect.fn("GitHub.repository")(function* (slug: string) {
  const [owner, repo] = String.split(slug, "/")
  if (!/^[\w.-]+\/[\w.-]+$/.test(slug)) {
    return yield* UnsafeDeployment.make({ message: "Expected owner/repository." })
  }
  const github = yield* Auth.github
  const context = yield* Layer.build(github)
  const [info, policy, reviewer] = yield* Effect.all(
    [getRepository({ owner, repo }), getCustomOidcSubClaimForRepo({ owner, repo }), getAuthenticated({})],
    { concurrency: "unbounded" },
  ).pipe(Effect.provideContext(context))
  const name = info.owner.login
  const immutable = `repo:${name}@${info.owner.id}/${info.name}@${info.id}`
  const legacy = `repo:${info.full_name}`
  const subject = policy.sub_claim_prefix ?? (policy.use_immutable_subject === true ? immutable : legacy)
  if (
    !policy.use_default ||
    ![immutable, legacy].includes(subject) ||
    String.toLowerCase(info.full_name) !== String.toLowerCase(slug)
  ) {
    return yield* UnsafeDeployment.make({
      message: "Check the GitHub repository and its OIDC subject settings.",
    })
  }
  return {
    github,
    repo: { id: info.id, owner: name, repository: info.name, reviewer: reviewer.login, subject },
  }
})

function bootstrap(
  graph: Layer.Layer<GraphCredentials>,
  tenantId: TenantId,
  { github, repo }: Effect.Success<ReturnType<typeof repository>>,
  clients: Clients,
) {
  const { id, owner, repository, subject } = repo
  const scope = { owner, repository }
  const providers = Layer.effect(GitHubProviders, providerCollection([Environment, Variable])).pipe(
    Layer.provide([EnvironmentProvider(), VariableProvider()]),
  )
  return Stack(
    "ThrowbackBootstrap",
    {
      providers: Layer.mergeAll(providers, applicationProvider, accessProvider).pipe(
        Layer.provideMerge([github, graph]),
      ),
      state: localState(),
    },
    Effect.gen(function* () {
      const environment = yield* Environment("Infrastructure", {
        ...scope,
        deploymentBranchPolicy: { customBranchPolicies: [branch] },
        name: environmentName,
        reviewers: { users: [repo.reviewer] },
      })
      const deployment = yield* Application("Deployment", {
        access: [{ id: ownedBy, type: "Role" }],
        audience: "AzureADMyOrg",
        displayName: `Throwback Actions (${owner}/${repository})`,
        target: { uniqueName: `throwback-${id}-actions` },
      })
      const trust = yield* DeploymentAccess("Access", {
        applicationId: deployment.objectId,
        clients: [clients.tv, clients.mcp],
        environment: environment.name,
        principalId: deployment.principalId,
        subject,
      })
      // A previous bootstrap may already be active. Wait for access before publishing any IDs.
      const approved = allOutputs(trust.subject, deployment.appId).pipe(
        mapOutput(([, deploymentId]) => ({ deploymentId, tenantId, ...clients })),
      )
      const ids = yield* Variables({
        ...scope,
        variables: {
          THROWBACK_DEPLOY_CLIENT_ID: approved.deploymentId,
          THROWBACK_MCP_CLIENT_ID: approved.mcp,
          THROWBACK_TENANT_ID: approved.tenantId,
          THROWBACK_TV_CLIENT_ID: approved.tv,
        },
      })
      // The workflow activates only after the trust and all four public IDs are ready.
      const ready = allOutputs(trust.subject, ...Array.map(ids, (id) => id.updatedAt)).pipe(
        mapOutput(([subject]) => subject),
      )
      const name = "THROWBACK_DEPLOY_SUBJECT"
      yield* Variable(name, { ...scope, name, value: ready })
      return { deployment: deployment.appId, subject: trust.subject }
    }).pipe(RemovalPolicy.protect()),
  )
}

export const prepare = Effect.fn("GitHubBootstrap.prepare")(function* (slug: string, tenantId: TenantId) {
  const resolved = yield* repository(slug)
  const { repo } = resolved
  const configure = Effect.fn("GitHubBootstrap.configure")(function* (clients: Clients) {
    const credentials = yield* GraphCredentials
    const graph = Layer.succeed(GraphCredentials, credentials)
    return yield* Deployment.execute(
      bootstrap(graph, tenantId, resolved, clients),
      Deployment.Mode.Bootstrap({
        message:
          `${repo.subject}:environment:${environmentName} · ${branch} · reviewer @${repo.reviewer}\n` +
          "Configure this environment, grant Application.ReadWrite.OwnedBy and enable deployments?",
        stage: `${tenantId}-${repo.id}`,
      }),
    )
  })
  return { configure }
})

export * as GitHubBootstrap from "./GitHubBootstrap.ts"
