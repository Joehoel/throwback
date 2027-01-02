import { make } from "@weft/loom/loom"

import { Container, VStack } from "../layout/layout.component.ts"
import { Heading, Text } from "./typography.component.ts"

export const typography = make({
  args: { body: "Een wandeling over de stadsmuren.", title: "Een avond in Dubrovnik", tone: "default" },
  render: (h, args) =>
    Container(h, {
      children: [
        VStack(h, {
          children: [
            Heading(h, { children: args.title, level: 2 }),
            Text(h, { children: args.body, tone: args.tone }),
            Text(h, { children: "Augustus 2024", size: "detail", tone: "muted" }),
          ],
        }),
      ],
    }),
  scenarios: { error: { args: { body: "Foto niet gevonden.", tone: "error" }, steps: [] } },
  title: "Typography",
})
