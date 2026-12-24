import { layer as interactionLayer } from "alchemy/Interaction"
import { Effect, Layer } from "effect"
import { CliConfig, CliError, Command, Flag, GlobalFlag } from "effect/cli"

import { configuredClients } from "./Clients.ts"
import { LocalClients } from "./LocalClients.ts"
import { Provisioning } from "./Provisioning.ts"
import { runMain } from "./Runtime.ts"
import { wizard } from "./Wizard.ts"

const flag = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withoutNegation, Flag.withDefault(false), Flag.withDescription(description))

const command = Command.make(
  "setup",
  {
    local: flag("local", "Save TV and MCP client IDs from the environment without contacting Entra."),
    official: flag("official", "Remove local overrides and use the checked-in client IDs."),
  },
  ({ local, official }) => {
    if (official) {
      return LocalClients.Service.use((store) => store.reset)
    }

    if (local) {
      return configuredClients.pipe(Effect.flatMap(Provisioning.save))
    }

    return wizard
  },
).pipe(
  Command.withDescription("Configure Throwback's OneDrive clients."),
  Command.validate(({ local, official }) =>
    local && official
      ? Effect.fail(CliError.ValidationError.make({ message: "Choose either --local or --official." }))
      : Effect.void,
  ),
)

const run = Command.runWith(command, { renderErrors: false, version: "source" })

/** @stability unstable */
export const setup = Effect.fn("Throwback.setup")(function* ({
  args,
  directory = import.meta.dirname + "/../android",
}: {
  args: ReadonlyArray<string>
  directory?: string
}) {
  const local = yield* Layer.build(LocalClients.layer(directory))

  yield* run(args).pipe(
    Effect.provideService(CliConfig.CliConfig, { builtIns: [GlobalFlag.Help] }),
    Effect.provideContext(local),
  )
})

if (import.meta.main) {
  runMain(
    Effect.gen(function* () {
      const ui = yield* Layer.build(interactionLayer())

      yield* setup({ args: process.argv.slice(2) }).pipe(Effect.provideContext(ui))
    }),
  )
}
