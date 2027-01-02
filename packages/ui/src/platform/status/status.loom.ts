import { make } from "@weft/loom/loom"

import { Container } from "../layout/layout.component.ts"
import { Status } from "./status.component.ts"

export const status = make({
  args: { detail: "De database is bereikbaar.", title: "Platform verbonden", tone: "success" },
  render: (h, args) => Container(h, { centered: true, children: [Status(h, args)] }),
  scenarios: {
    checking: {
      args: { detail: "Even geduld.", title: "Verbinding controleren…", tone: "pending" },
      steps: [],
    },
    failed: {
      args: { detail: "Probeer het opnieuw.", title: "Verbinding mislukt", tone: "error" },
      steps: [],
    },
  },
  title: "Status",
})
