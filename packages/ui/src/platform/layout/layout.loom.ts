import { make } from "@weft/loom/loom"

import { Logo } from "../media/media.component.ts"
import { Heading, Text } from "../typography/typography.component.ts"
import { Container, HStack, Section, Stack, VStack } from "./layout.component.ts"

export const layout = make({
  args: { centered: true, direction: "row", gap: "lg" },
  render: (h, args) =>
    Container(h, {
      centered: args.centered,
      children: [
        Section(h, {
          children: [
            VStack(h, {
              align: "center",
              children: [
                Logo(h),
                Heading(h, { children: "Kroatië", level: 1 }),
                Stack(h, {
                  children: [
                    Text(h, { children: "Dubrovnik" }),
                    HStack(h, {
                      children: [Text(h, { children: "Augustus" }), Text(h, { children: "2024" })],
                      gap: "xs",
                    }),
                  ],
                  direction: args.direction,
                  gap: args.gap,
                }),
              ],
              gap: args.gap,
            }),
          ],
          label: "Reis",
        }),
      ],
    }),
  scenarios: {
    column: { args: { direction: "column" }, steps: [] },
    compact: { args: { gap: "xs" }, steps: [] },
  },
  title: "Layout",
})
