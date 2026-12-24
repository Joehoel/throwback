import type { Clients } from "./alchemy.run.ts"
import * as GitHub from "@alchemy.run/github"
import * as Actions from "@distilled.cloud/github/actions"
import * as Git from "@distilled.cloud/github/Credentials"
import * as Repos from "@distilled.cloud/github/repos"
import * as Graph from "@distilled.cloud/microsoft/Credentials"
import { RemovalPolicy, Stack, localState } from "alchemy"
import { Config, Effect, Layer, type Redacted } from "effect"
import { SetupError } from "./credentials.ts"
import { application, applicationProvider } from "./entra/Application.ts"
import { DeploymentAccess, accessProvider, ownedBy } from "./entra/DeploymentAccess.ts"

export const repository = Effect.fn("GitHub.repository")(function* (slug: string) {
  const [owner, repo] = slug.split("/")
  if (!/^[\w.-]+\/[\w.-]+$/.test(slug)) return yield* new SetupError({ message: "Expected owner/repository." })
  const token = yield* Config.Redacted("GITHUB_TOKEN")
  const [info, policy] = yield* Effect.all([
    Repos.get({ owner, repo }), Actions.getCustomOidcSubClaimForRepo({ owner, repo }),
  ]).pipe(Effect.provide(Git.credentials({ token })))
  const name = info.owner.login
  const immutable = `repo:${name}@${info.owner.id}/${info.name}@${info.id}`
  const legacy = `repo:${info.full_name}`
  const subject = policy.sub_claim_prefix ?? (policy.use_immutable_subject ? immutable : legacy)
  if (!policy.use_default || ![immutable, legacy].includes(subject) || info.full_name.toLowerCase() !== slug.toLowerCase()) {
    return yield* new SetupError({ message: "Check the GitHub repository and its OIDC subject settings." })
  }
  return { owner: name, repository: info.name, subject, id: info.id }
})

export function bootstrap(
  bearerToken: Redacted.Redacted<string>, tenantId: string,
  repo: Effect.Success<ReturnType<typeof repository>>, clients: Clients,
) {
  const { owner, repository, id, subject } = repo
  const scope = { owner, repository }
  return Stack("ThrowbackBootstrap", {
    state: localState(),
    providers: Layer.mergeAll(GitHub.providers(), applicationProvider, accessProvider)
      .pipe(Layer.provideMerge(Graph.fromBearerToken({ bearerToken }))),
  }, Effect.gen(function* () {
    const environment = yield* GitHub.Environment("Infrastructure", {
      ...scope, name: "throwback-infra", deploymentBranchPolicy: { customBranchPolicies: ["main"] },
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
      AZURE_TENANT_ID: tenantId, AZURE_CLIENT_ID: deployment.appId,
      THROWBACK_TV_CLIENT_ID: clients.tv, THROWBACK_MCP_CLIENT_ID: clients.mcp,
      THROWBACK_DEPLOY_SUBJECT: trust.subject,
    })) {
      yield* GitHub.Variable(name, { ...scope, name, value }).pipe(RemovalPolicy.protect())
    }
    return { deployment: deployment.appId, subject: trust.subject }
  }))
}
