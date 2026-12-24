import { confirm as confirmPrompt, select, text } from "alchemy/Interaction"
import { Console, Effect, Option, Schema } from "effect"

import { Clients } from "./Clients.ts"
import { ClientId, TenantId } from "./entra/Ids.ts"
import { LocalClients } from "./LocalClients.ts"
import { Provisioning } from "./Provisioning.ts"

const InstallationName = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,40}$/))

const ask = <A>(message: string, schema: Schema.Codec<A, string>, initialValue?: string) =>
  text({
    initialValue,
    message,
    validate: (value) =>
      Option.isSome(Schema.decodeOption(schema)(value)) ? undefined : "Invalid " + message,
  }).pipe(Effect.flatMap(Schema.decodeEffect(schema)))

const confirm = (message: string) => confirmPrompt({ initialValue: false, message })

/** @stability unstable */
export const wizard = Effect.gen(function* () {
  const local = yield* LocalClients.Service

  const route = yield* select({
    message: "Throwback · OneDrive setup",
    options: [
      { label: "Create or manage registrations in my Entra tenant", value: "manage" },
      { label: "Use my existing public IDs without changing Entra", value: "ids" },
      { label: "Use the checked-in configuration", value: "official" },
    ],
  })

  if (route === "official") {
    if (yield* confirm("Remove the local client ID override?")) {
      yield* local.reset
    }

    return
  }

  const current = yield* local.load.pipe(Effect.map(Option.getOrUndefined))
  const manage = route === "manage"

  if (manage) {
    yield* Console.log("Leave a client ID empty to create or recover it by installation name.")
  }

  const selection = (schema: typeof ClientId) =>
    manage ? Schema.Union([schema, Schema.Literal("")]) : schema

  const tv = yield* ask("TV client ID", selection(ClientId), current?.tv)
  const mcp = yield* ask("MCP client ID", selection(Clients.fields.mcp), current?.mcp)

  const hasBothIds = tv !== "" && mcp !== ""

  if (hasBothIds) {
    const clients = yield* Schema.decodeEffect(Clients)({ mcp, tv })

    if (!manage) {
      return yield* Provisioning.save(clients)
    }
  }

  const name = hasBothIds ? "" : yield* ask("Installation name in this tenant", InstallationName, "throwback")

  const tenantId = yield* ask("Tenant ID", TenantId)
  const clientId = yield* ask("Admin sign-in client ID (see docs/infrastructure.md)", ClientId)

  const repository = (yield* confirm("Set up GitHub Actions with OIDC? Requires GITHUB_TOKEN."))
    ? yield* text({ message: "GitHub owner/repository" })
    : undefined

  yield* Provisioning.configure({
    clientId,
    repository,
    targets: {
      mcp: mcp !== "" ? { appId: mcp } : { uniqueName: name + "-mcp" },
      tv: tv !== "" ? { appId: tv } : { uniqueName: name + "-tv" },
    },
    tenantId,
  })
})
