import { make } from "@weft/loom/loom"
import { HtmlLocator } from "effect/ui/html/testing"

import { Container, VStack } from "../layout/layout.component.ts"
import { Text } from "../typography/typography.component.ts"
import { Button, Link } from "./button.component.ts"

export const button = make({
  args: { busy: false, disabled: false, label: "Opnieuw controleren", presses: 0 },
  render: (h, args) =>
    Container(h, {
      children: [
        VStack(h, {
          align: "center",
          children: [
            Button(h, {
              busy: args.busy,
              disabled: args.disabled,
              icon: "refresh",
              label: args.label,
              onPress: { presses: args.presses + 1 },
            }),
            Link(h, {
              disabled: args.disabled || args.busy,
              href: "#example",
              label: "Voorbeeldlink",
              tone: "quiet",
            }),
            Link(h, {
              disabled: args.disabled || args.busy,
              href: "#folder",
              icon: "camera",
              label: "Camera-album",
              tone: "row",
            }),
            Text(h, { children: `Aantal controles: ${args.presses}` }),
          ],
        }),
      ],
    }),
  scenarios: {
    busy: { args: { busy: true }, steps: [] },
    disabled: { args: { disabled: true }, steps: [] },
    retry: [
      (root: HTMLElement) =>
        HtmlLocator.click(HtmlLocator.getByRole(root, "button", { name: "Opnieuw controleren" })),
    ],
  },
  title: "Button",
})
