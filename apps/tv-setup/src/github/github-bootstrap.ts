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
import { Application, applicationProvider } from "@throwback/entra/application"
import { Deployment } from "@throwback/entra/deployment"
import { UnsafeDeployment } from "@throwback/entra/errors"
import { Graph } from "@throwback/entra/graph"
import type { TenantId } from "@throwback/entra/ids"
import { RemovalPolicy, Stack, localState } from "alchemy"
import { all as allOutputs, map as mapOutput } from "alchemy/Output"
import { collection as providerCollection } from "alchemy/Provider"
import { Array, Effect, Layer, Schema, String } from "effect"

import { Auth } from "../auth.ts"
import { clientKeys, type Clients } from "../clients.ts"
import { DeploymentAccess, accessProvider } from "./deployment-access.ts"

const environmentName = "throwback-infra"
const branch = "main"

const part = Schema.String.check(Schema.isPattern(/^[\w.-]+$/))
const parseRepository = Schema.decodeUnknownEffect(Schema.TemplateLiteralParser([part, "/", part]))

const repository = Effect.fn("GitHub.repository")(function* (slug: string) {
  const [owner, , repo] = yield* parseRepository(slug).pipe(
    Effect.mapError(() => UnsafeDeployment.make({ message: "Expected owner/repository." })),
  )

  const github = yield* Auth.github
  const context = yield* Layer.build(github)

  const { info, policy, reviewer } = yield* Effect.all(
    {
      info: getRepository({ owner, repo }),
      policy: getCustomOidcSubClaimForRepo({ owner, repo }),
      reviewer: getAuthenticated({}),
    },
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
        access: [Graph.applicationReadWriteOwnedBy],
        audience: "AzureADMyOrg",
        displayName: `Throwback Actions (${owner}/${repository})`,
        target: { uniqueName: `throwback-${id}-actions` },
      })

      const trust = yield* DeploymentAccess("Access", {
        applicationId: deployment.objectId,
        environment: environment.name,
        principalId: deployment.principalId,
        subject,
        tv: clients.tv,
      })

      const approved = allOutputs(trust.subject, deployment.appId).pipe(
        mapOutput(([, deploymentId]) => ({ deploymentId, tenantId, ...clients })),
      )

      const ids = yield* Variables({
        ...scope,
        variables: {
          [clientKeys.tv]: approved.tv,
          THROWBACK_DEPLOY_CLIENT_ID: approved.deploymentId,
          THROWBACK_TENANT_ID: approved.tenantId,
        },
      })

      const ready = allOutputs(trust.subject, ...Array.map(ids, (id) => id.updatedAt)).pipe(
        mapOutput(([subject]) => subject),
      )

      const name = "THROWBACK_DEPLOY_SUBJECT"

      yield* Variable(name, { ...scope, name, value: ready })

      return { deployment: deployment.appId }
    }).pipe(RemovalPolicy.protect()),
  )
}

const prepare = Effect.fn("GitHubBootstrap.prepare")(function* (slug: string, tenantId: TenantId) {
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

/** @stability unstable */
export const GitHubBootstrap = { prepare }
