import { expect, it } from "@effect/vitest"
import { Record, Array as Arr, Struct } from "effect"

import { tokens } from "./contract.token.ts"
import { throwback } from "./throwback.theme.ts"

it("defines every token in the compiled Throwback theme", () => {
  const values = Arr.map(Record.keys(throwback.vars.base), (name) => `var(${name})`)

  for (const group of Record.values(tokens)) {
    for (const key of Struct.keys(group)) {
      expect(values).toContain(group[key])
    }
  }
})
