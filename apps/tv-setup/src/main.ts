import { Effect } from "effect"
import { CliConfig, CliError, Command, Flag, GlobalFlag } from "effect/cli"

import { configuredClients } from "./clients.ts"
import { LocalClients } from "./local-clients.ts"
import { Provisioning } from "./provisioning.ts"
import { runMain } from "./runtime.ts"
import { wizard } from "./wizard.ts"

const flag = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withoutNegation, Flag.withDefault(false), Flag.withDescription(description))

const command = Command.make(
  "setup",
  {
    local: flag("local", "Save the TV client ID from the environment without contacting Entra."),
    official: flag("official", "Remove local overrides and use the checked-in client ID."),
  },
  ({ local, official }) => {
    if (official) {
      return LocalClients.use((store) => store.reset)
    }

    if (local) {
      return configuredClients.pipe(Effect.flatMap(Provisioning.save))
    }

    return wizard
  },
).pipe(
  Command.withDescription("Configure Throwback TV's OneDrive client."),
  Command.validate(({ local, official }) =>
    local && official
      ? Effect.fail(CliError.ValidationError.make({ message: "Choose either --local or --official." }))
      : Effect.void,
  ),
)

const run = Command.runWith(command, { renderErrors: false, version: "source" })

/** @stability unstable */
export const setup = Effect.fn("Throwback.setup")(
  ({
    args,
    directory = import.meta.dirname + "/../../../android",
  }: {
    args: ReadonlyArray<string>
    directory?: string
  }) =>
    run(args).pipe(
      Effect.provideService(CliConfig.CliConfig, { builtIns: [GlobalFlag.Help] }),
      Effect.provideServiceEffect(LocalClients, LocalClients.make(directory)),
    ),
)

if (import.meta.main) {
  runMain({ interactive: true, program: setup({ args: process.argv.slice(2) }) })
}
