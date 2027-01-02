import { makeSingle } from "@weft/design-system/kit"
import { make, makeOverride } from "@weft/design-system/recipe"
import { Length } from "@weft/design-system/style"
import { make as variant } from "@weft/design-system/variant"
import { FontVariantNumeric, OverflowWrap, Target } from "@weft/engine-html-css/web"
import { Schema } from "effect"

import { leading, tokens } from "../theme/contract.token.ts"

const { Color, Font, TypeSize, Weight } = tokens

const base = { color: Color.Text, fontFamily: Font.Body, margin: Length.Zero }

const title = make(makeSingle("Heading"))({
  base: { root: { ...base, fontSize: TypeSize.Title, fontWeight: Weight.Strong, lineHeight: leading.tight } },
  variants: {
    size: variant(Schema.Literals(["title", "display"]), {
      display: { root: { fontSize: TypeSize.Display } },
      title: { root: { fontSize: TypeSize.Title } },
    }),
  },
})

export const heading = makeOverride(
  title,
  Target,
)({
  base: { root: { overflowWrap: OverflowWrap.Anywhere } },
  variants: { size: { display: { root: { media: { narrow: { fontSize: TypeSize.SmallDisplay } } } } } },
})

const paragraph = make(makeSingle("Text"))({
  base: {
    root: { ...base, fontSize: TypeSize.Body, fontWeight: Weight.Regular, lineHeight: leading.normal },
  },
  variants: {
    size: variant(Schema.Literals(["body", "detail"]), {
      body: { root: { fontSize: TypeSize.Body } },
      detail: { root: { fontSize: TypeSize.Detail } },
    }),
    tone: variant(Schema.Literals(["default", "muted", "error", "success", "accent"]), {
      accent: { root: { color: Color.Accent } },
      default: { root: { color: Color.Text } },
      error: { root: { color: Color.Error } },
      muted: { root: { color: Color.Muted } },
      success: { root: { color: Color.Success } },
    }),
    weight: variant(Schema.Literals(["regular", "strong"]), {
      regular: { root: { fontWeight: Weight.Regular } },
      strong: { root: { fontWeight: Weight.Strong } },
    }),
  },
})

export const text = makeOverride(
  paragraph,
  Target,
)({
  base: { root: { fontVariantNumeric: FontVariantNumeric.TabularNums, overflowWrap: OverflowWrap.Anywhere } },
})
