import { Button, Status } from "@throwback/ui"
import { DateTime, Match, flow } from "effect"

import { centeredPage } from "../../platform/application/layout.view.ts"
import { Connection, Message } from "./connection.define.ts"

const formatTime = flow(
  DateTime.fromEpochSeconds,
  DateTime.formatIntl(new Intl.DateTimeFormat("nl-NL", { timeStyle: "medium" })),
)

export const view = Connection.view((h, status) =>
  centeredPage({
    children: [
      Match.value(status).pipe(
        Match.when("checking", () =>
          Status(h, {
            detail: "De API vraagt de tijd op bij D1.",
            title: "Verbinding controleren…",
            tone: "pending",
          }),
        ),
        Match.when("offline", () =>
          Status(h, {
            detail: "De API of de database is niet bereikbaar.",
            title: "Verbinding mislukt",
            tone: "error",
          }),
        ),
        Match.orElse(({ checkedAt }) =>
          Status(h, {
            detail: `D1 antwoordde om ${formatTime(checkedAt)} via de API.`,
            title: "Platform verbonden",
            tone: "success",
          }),
        ),
      ),
      Button(h, {
        disabled: status === "checking",
        icon: "refresh",
        label: "Opnieuw controleren",
        onPress: Message.Retry(),
      }),
    ],
    gap: "lg",
    h,
  }),
)
