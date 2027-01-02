import { ClientId, TenantId } from "@throwback/entra/ids"
import { confirm as confirmPrompt, select, text } from "alchemy/Interaction"
import { Console, Effect, Option, Schema } from "effect"

import { Clients } from "./clients.ts"
import { LocalClients } from "./local-clients.ts"
import { Provisioning } from "./provisioning.ts"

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
  const local = yield* LocalClients

  const route = yield* select({
    message: "Throwback · OneDrive setup",
    options: [
      { label: "Create or manage the TV registration in my Entra tenant", value: "manage" },
      { label: "Use my existing public TV ID without changing Entra", value: "ids" },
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

  const selection = manage ? Schema.Union([ClientId, Schema.Literal("")]) : ClientId
  const tv = yield* ask("TV client ID", selection, current?.tv)

  if (!manage && tv !== "") {
    return yield* Provisioning.save(Clients.make({ tv }))
  }

  const name = tv === "" ? yield* ask("Installation name in this tenant", InstallationName, "throwback") : ""
  const tenantId = yield* ask("Tenant ID", TenantId)
  const clientId = yield* ask("Admin sign-in client ID (see docs/infrastructure.md)", ClientId)

  const repository = (yield* confirm("Set up GitHub Actions with OIDC? Requires GITHUB_TOKEN."))
    ? yield* text({ message: "GitHub owner/repository" })
    : undefined

  yield* Provisioning.configure({
    clientId,
    repository,
    targets: {
      tv: tv !== "" ? { appId: tv } : { uniqueName: name + "-tv" },
    },
    tenantId,
  })
})
