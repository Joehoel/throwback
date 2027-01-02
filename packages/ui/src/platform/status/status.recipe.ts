import { makeSingle } from "@weft/design-system/kit"
import { make, makeOverride } from "@weft/design-system/recipe"
import { make as variant } from "@weft/design-system/variant"
import { Target } from "@weft/engine-html-css/web"
import { Schema } from "effect"

import { tokens } from "../theme/contract.token.ts"

const { Color, Shadow, Size } = tokens

const indicator = make(makeSingle("Indicator"))({
  base: { root: { height: Size.Indicator, width: Size.Indicator } },
  variants: {
    tone: variant(Schema.Literals(["pending", "success", "error"]), {
      error: { root: { backgroundColor: Color.Error } },
      pending: { root: { backgroundColor: Color.Pending } },
      success: { root: { backgroundColor: Color.Success } },
    }),
  },
})

export const status = makeOverride(
  indicator,
  Target,
)({ base: { root: { borderRadius: Size.Pill, boxShadow: Shadow.Indicator } } })
