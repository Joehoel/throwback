import { expect, it } from "@effect/vitest"

import { container, stack } from "./layout.recipe.ts"

it("defaults to a vertical stack with a medium gap", () => {
  expect(stack.slots.root()).toBe(stack.slots.root({ direction: "column", gap: "md" }))
  expect(stack.slots.root({ direction: "row" })).not.toBe(stack.slots.root())
  expect(stack.slots.root({ gap: "none" })).not.toBe(stack.slots.root())
})

it("applies centering independently of the viewport height", () => {
  const layouts = [
    container.slots.root(),
    container.slots.root({ centered: true }),
    container.slots.root({ fullScreen: true }),
    container.slots.root({ centered: true, fullScreen: true }),
  ]

  expect(new Set(layouts).size).toBe(4)
})
