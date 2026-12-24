import * as UI from "alchemy/Interaction"
import { Console, Effect, Layer, Option, Schema } from "effect"
import { run } from "./alchemy.run.ts"
import { GitHubBootstrap } from "./GitHubBootstrap.ts"
import { Registrations } from "./Registrations.ts"
import { Auth } from "./Auth.ts"
import { SetupError } from "./Errors.ts"
import { ClientId, Clients, configuredClients, InstallationName, TenantId } from "./Clients.ts"
import { LocalClients } from "./LocalClients.ts"

const ask = <A>(message: string, schema: Schema.Codec<A, string>, initialValue?: string) =>
  UI.text({
    message, initialValue,
    validate: value => Option.isSome(Schema.decodeUnknownOption(schema)(value)) ? undefined : "Invalid " + message,
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(schema)))

const confirm = (message: string) => UI.confirm({ message, initialValue: false })

const configure = Effect.fn("Throwback.setup")(function* (args: string[]) {
  const local = yield* LocalClients.Service
  const flag = args.join(" ")
  if (flag && flag !== "--local" && flag !== "--official") {
    return yield* new SetupError({ message: "Usage: bun run setup [--local | --official]" })
  }
  const route = flag || (yield* UI.select({
    message: "Throwback · OneDrive setup",
    options: [
      { value: "manage", label: "Create or manage registrations in my Entra tenant" },
      { value: "ids", label: "Use my existing public IDs without changing Entra" },
      { value: "--official", label: "Use the checked-in configuration" },
    ],
  }))
  if (route === "--official") {
    if (flag || (yield* confirm("Remove the local client ID override?"))) yield* local.reset
    return
  }

  const save = (clients: Clients) => local.save(clients).pipe(
    Effect.andThen(Console.log("Saved public client IDs to android/throwback.local.properties.")),
  )
  if (route === "--local") return yield* save(yield* configuredClients)

  const current = Option.getOrUndefined(yield* local.load)
  const manage = route === "manage"
  if (manage) yield* Console.log("Leave a client ID empty to create or recover it by installation name.")
  const selection = (schema: typeof ClientId) => manage ? Schema.Union([schema, Schema.Literal("")]) : schema
  const tv = yield* ask("TV client ID", selection(ClientId), current?.tv)
  const mcp = yield* ask("MCP client ID", selection(Clients.fields.mcp), current?.mcp)
  if (tv && mcp) {
    const clients = yield* Schema.decodeUnknownEffect(Clients)({ tv, mcp })
    if (!manage) return yield* save(clients)
  }

  const name = tv && mcp ? "" : yield* ask("Installation name in this tenant", InstallationName, "throwback")
  const tenantId = yield* ask("Tenant ID", TenantId)
  const clientId = yield* ask("Admin sign-in client ID (see docs/infrastructure.md)", ClientId)
  if (clientId === tv || clientId === mcp) return yield* new SetupError({ message: "Use a separate admin sign-in client." })
  const github = (yield* confirm("Set up GitHub Actions with OIDC? Requires GITHUB_TOKEN."))
    ? yield* GitHubBootstrap.prepare(yield* UI.text({ message: "GitHub owner/repository" }), tenantId) : undefined
  const graph = Auth.management({ tenantId, clientId, bootstrap: !!github })
  yield* Effect.gen(function* () {
    const registrations = yield* Registrations.Service
    const clients = yield* registrations.configure({
      tv: tv ? { appId: tv } : { uniqueName: name + "-tv" },
      mcp: mcp ? { appId: mcp } : { uniqueName: name + "-mcp" },
    }, tenantId)
    if (Option.isNone(clients)) return
    yield* save(clients.value)
    if (github) yield* github.configure(clients.value)
  }).pipe(Effect.provide(Registrations.layer.pipe(Layer.provideMerge(graph))))
})

export const setup = (args: string[], directory = import.meta.dirname + "/../android") =>
  configure(args).pipe(Effect.provide(LocalClients.layer(directory)))

if (import.meta.main) await run(setup(process.argv.slice(2)))
