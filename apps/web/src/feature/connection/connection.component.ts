import { Command } from "effect/ui"

import { CheckDatabase } from "./connection.command.ts"
import { Connection, Message } from "./connection.define.ts"
import { view } from "./connection.view.ts"

const check = CheckDatabase.make().pipe(
  Command.match({ onFailure: () => Message.Failed(), onSuccess: Message.Connected }),
)

export const Platform = Connection.make({
  init: ($) => $.set("checking").run(check),
  update: ($, message) =>
    Message.match(message, {
      Connected: ({ checkedAt }) => ({ checkedAt }),
      Failed: () => $.set("offline"),
      Retry: () => $.set("checking").run(check),
    }),
  view,
})
