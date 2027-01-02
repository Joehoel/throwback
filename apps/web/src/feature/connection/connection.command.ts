import { Health } from "@throwback/platform/contract"
import { Schema } from "effect"
import { Command } from "effect/ui"

import { connectHealth } from "../../platform/http/client.command.ts"

export class CheckDatabase extends Command.Service<CheckDatabase>()("Platform/CheckDatabase", {
  error: Schema.Void,
  success: Health,
}) {}

export const connectionCommands = CheckDatabase.toLayer(connectHealth())
