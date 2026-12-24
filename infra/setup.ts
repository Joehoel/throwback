import * as UI from "alchemy/Interaction"
import { Effect } from "effect"
import { CliConfig, CliError, Command, Flag, GlobalFlag } from "effect/cli"
import { configuredClients } from "./Clients.ts"
import { LocalClients } from "./LocalClients.ts"
import { Provisioning } from "./Provisioning.ts"
import { runMain } from "./Runtime.ts"
import { wizard } from "./Wizard.ts"

const flag = (name: string, description: string) => Flag.Boolean(name).pipe(
  Flag.withoutNegation, Flag.withDefault(false), Flag.withDescription(description),
)

const command = Command.make("setup", {
  local: flag("local", "Save TV and MCP client IDs from the environment without contacting Entra."),
  official: flag("official", "Remove local overrides and use the checked-in client IDs."),
}, ({ local, official }) => {
  if (official) return LocalClients.Service.use(store => store.reset)
  if (local) return configuredClients.pipe(Effect.flatMap(Provisioning.save))
  return wizard
}).pipe(
  Command.withDescription("Configure Throwback's OneDrive clients."),
  Command.validate(({ local, official }) => local && official
    ? Effect.fail(new CliError.ValidationError({ message: "Choose either --local or --official." }))
    : Effect.void),
)

const run = Command.runWith(command, { version: "source", renderErrors: false })

export const setup = (args: readonly string[], directory = import.meta.dirname + "/../android") =>
  run(args).pipe(
    Effect.provide(CliConfig.layer({ builtIns: [GlobalFlag.Help] })),
    Effect.provide(LocalClients.layer(directory)),
  )

if (import.meta.main) runMain(setup(process.argv.slice(2)).pipe(Effect.provide(UI.layer())))
