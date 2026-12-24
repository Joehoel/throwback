import { parseEnv } from "node:util"
import * as Alchemist from "alchemy/Alchemist"
import * as UI from "alchemy/Interaction"
import { Console, Effect, FileSystem, Schema } from "effect"
import { applications, checkClients, configuredClients, preview, run, type Clients } from "./alchemy.run.ts"
import { bootstrap, repository } from "./bootstrap.ts"
import { Guid, managementLogin, SetupError } from "./credentials.ts"

const validId = Schema.is(Guid)
const askId = (message: string, initialValue?: string, optional = false) => UI.text({
  message, initialValue,
  validate: value => (optional && !value) || validId(value) ? undefined : "Enter an application or tenant GUID.",
}).pipe(Effect.map(value => value.toLowerCase()))

const confirm = (message: string) => UI.confirm({ message, initialValue: false })

export const setup = Effect.fn("Throwback.setup")(function* (args: string[], directory = import.meta.dirname + "/../android") {
  const fs = yield* FileSystem.FileSystem
  const file = directory + "/throwback.local.properties"
  const local = yield* fs.exists(file)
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
    if (local && (flag || (yield* confirm("Remove the local client ID override?")))) yield* fs.remove(file)
    return
  }

  const save = Effect.fn(function* ({ tv, mcp }: Clients) {
    yield* checkClients(tv, mcp)
    const temp = yield* fs.makeTempFileScoped({ directory })
    yield* fs.writeFileString(temp, `THROWBACK_TV_CLIENT_ID=${tv}\nTHROWBACK_MCP_CLIENT_ID=${mcp}\n`)
    yield* fs.rename(temp, file)
    yield* Console.log("Saved public client IDs to android/throwback.local.properties.")
  })
  if (route === "--local") return yield* save(yield* configuredClients)

  const current = local ? parseEnv(yield* fs.readFileString(file)) : {}
  const manage = route === "manage"
  if (manage) yield* Console.log("Leave a client ID empty to create or recover it by installation name.")
  const tv = yield* askId("TV client ID", current.THROWBACK_TV_CLIENT_ID, manage)
  const mcp = yield* askId("MCP client ID", current.THROWBACK_MCP_CLIENT_ID, manage)
  if (!manage) return yield* save({ tv, mcp })
  yield* checkClients(tv, mcp)

  const name = tv && mcp ? "" : yield* UI.text({
    message: "Installation name in this tenant", initialValue: "throwback",
    validate: s => /^[a-z][a-z0-9-]{0,40}$/.test(s) ? undefined : "Use lowercase letters, digits and hyphens.",
  })
  const tenantId = yield* askId("Tenant ID")
  const clientId = yield* askId("Admin sign-in client ID (see docs/infrastructure.md)")
  if (clientId === tv || clientId === mcp) return yield* new SetupError({ message: "Use a separate admin sign-in client." })
  const repo = (yield* confirm("Set up GitHub Actions with OIDC? Requires GITHUB_TOKEN."))
    ? yield* repository(yield* UI.text({ message: "GitHub owner/repository" })) : undefined
  const token = yield* managementLogin(tenantId, clientId, !!repo)
  const stack = applications(token, tv ? { appId: tv } : { uniqueName: name + "-tv" },
    mcp ? { appId: mcp } : { uniqueName: name + "-mcp" })
  const plan = yield* preview(stack, "local")
  if (!(yield* confirm(`Apply TV and MCP changes in ${tenantId} and save the public IDs?`))) return
  const clients = yield* Alchemist.apply(plan)
  yield* save(clients)

  if (repo) {
    // The GitHub providers check live branch policies and variables only during reconcile.
    const access = yield* preview(bootstrap(token, tenantId, repo, clients), `${tenantId}-${repo.id}`, true)
    yield* Console.log(`${repo.subject}:environment:throwback-infra · main · reviewer @${repo.reviewer}`)
    if (yield* confirm("Configure this environment, grant Application.ReadWrite.OwnedBy and enable deployments?")) {
      yield* Alchemist.apply(access)
    }
  }
})

if (import.meta.main) await run(setup(process.argv.slice(2)))
