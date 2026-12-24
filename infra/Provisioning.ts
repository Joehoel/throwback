import { Array, Console, Effect, Layer, Option } from "effect"

import { Auth } from "./Auth.ts"
import type { ClientId, Clients, TenantId } from "./Clients.ts"
import { GitHubBootstrap } from "./GitHubBootstrap.ts"
import { LocalClients } from "./LocalClients.ts"
import { Registrations } from "./Registrations.ts"

interface SetupRequest {
  readonly clientId: ClientId
  readonly repository?: string
  readonly targets: Registrations.Targets
  readonly tenantId: TenantId
}

/** @internal */
export const save = (clients: Clients) =>
  LocalClients.Service.use((local) => local.save(clients)).pipe(
    Effect.andThen(Console.log("Saved public client IDs to android/throwback.local.properties.")),
  )

export const configure = Effect.fn("Provisioning.configure")(function* (request: SetupRequest) {
  const { clientId, repository, targets, tenantId } = request
  if (Array.some([targets.tv, targets.mcp], (target) => "appId" in target && target.appId === clientId)) {
    return yield* Auth.AccessDenied.make({ message: "Use a separate admin sign-in client." })
  }
  const github = repository === undefined ? undefined : yield* GitHubBootstrap.prepare(repository, tenantId)
  const graph = Auth.management({ bootstrap: github !== undefined, clientId, tenantId })

  const context = yield* Layer.build(Registrations.layer.pipe(Layer.provideMerge(graph)))
  yield* Effect.gen(function* () {
    const registrations = yield* Registrations.Service
    const clients = yield* registrations.configure(targets, tenantId)
    if (Option.isNone(clients)) {
      return
    }
    yield* save(clients.value)
    if (github !== undefined) {
      yield* github.configure(clients.value)
    }
  }).pipe(Effect.provideContext(context))
})

export * as Provisioning from "./Provisioning.ts"
