import type { ClientId, TenantId } from "@throwback/entra/ids"
import { Console, Effect, Layer, Option } from "effect"

import { Auth } from "./auth.ts"
import type { Clients } from "./clients.ts"
import { GitHubBootstrap } from "./github/github-bootstrap.ts"
import { LocalClients } from "./local-clients.ts"
import { Registrations, type Targets } from "./registrations.ts"

interface SetupRequest {
  readonly clientId: ClientId
  readonly repository?: string
  readonly targets: Targets
  readonly tenantId: TenantId
}

const save = Effect.fn("Provisioning.save")(function* (clients: Clients) {
  const local = yield* LocalClients
  const file = yield* local.save(clients)

  yield* Console.log(`Saved public TV client ID to ${file}.`)
})

const configure = Effect.fn("Provisioning.configure")(function* (request: SetupRequest) {
  const { clientId, repository, targets, tenantId } = request

  if ("appId" in targets.tv && targets.tv.appId === clientId) {
    return yield* Auth.AccessDenied.make({ message: "Use a separate admin sign-in client." })
  }

  const github = repository === undefined ? undefined : yield* GitHubBootstrap.prepare(repository, tenantId)
  const graph = Auth.management({ bootstrap: github !== undefined, clientId, tenantId })

  const context = yield* Layer.build(graph)
  const clients = yield* Registrations.configure(targets, tenantId).pipe(Effect.provideContext(context))

  if (Option.isNone(clients)) {
    return
  }

  yield* save(clients.value)

  if (github !== undefined) {
    yield* github.configure(clients.value).pipe(Effect.provideContext(context))
  }
})

/** @stability unstable */
export const Provisioning = { configure, save }
