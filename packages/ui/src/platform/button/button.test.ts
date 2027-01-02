import { expect, it } from "@effect/vitest"
import { Record } from "effect"

import { icons } from "./icon.token.ts"

it.each(Record.toEntries(icons))("renders all strokes of the %s icon with the button style", (_, nodes) => {
  expect(nodes.length).toBeGreaterThan(0)

  for (const [tag, attributes] of nodes) {
    expect(tag).toBe("path")

    expect(attributes).toMatchObject({
      d: expect.stringMatching(/^M/),
      stroke: "currentColor",
      strokeLinecap: "round",
      strokeWidth: "1.5",
    })
  }
})
