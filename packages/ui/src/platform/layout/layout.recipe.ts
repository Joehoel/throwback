import { makeSingle } from "@weft/design-system/kit"
import { make, makeOverride } from "@weft/design-system/recipe"
import {
  Align,
  Display,
  FlexDirection,
  FlexWrap,
  Justify,
  Length,
  TextAlign,
} from "@weft/design-system/style"
import { make as variant, makeFlag } from "@weft/design-system/variant"
import { BoxSizing, Target } from "@weft/engine-html-css/web"
import { Schema } from "effect"

import { leading, tokens } from "../theme/contract.token.ts"

const { Color, Font, Size, Space, TypeSize, Viewport, Weight } = tokens

export const stack = make(makeSingle("Stack"))({
  base: { root: { display: Display.Flex, minWidth: Length.Zero } },
  variants: {
    align: variant(Schema.Literals(["start", "center", "end", "stretch"]), {
      center: { root: { alignItems: Align.Center } },
      end: { root: { alignItems: Align.End } },
      start: { root: { alignItems: Align.Start } },
      stretch: { root: { alignItems: Align.Stretch } },
    }),
    direction: variant(
      Schema.Literals(["row", "column"]),
      {
        column: { root: { flexDirection: FlexDirection.Column } },
        row: { root: { flexDirection: FlexDirection.Row } },
      },
      { default: "column" },
    ),
    gap: variant(
      Schema.Literals(["none", "xs", "sm", "md", "lg", "xl"]),
      {
        lg: { root: { gap: Space[6] } },
        md: { root: { gap: Space[3] } },
        none: { root: { gap: Length.Zero } },
        sm: { root: { gap: Space[2] } },
        xl: { root: { gap: Space[8] } },
        xs: { root: { gap: Space[1] } },
      },
      { default: "md" },
    ),
    justify: variant(Schema.Literals(["center", "between", "end"]), {
      between: { root: { justifyContent: Justify.Between } },
      center: { root: { justifyContent: Justify.Center } },
      end: { root: { justifyContent: Justify.End } },
    }),
    wrap: makeFlag({ root: { flexWrap: FlexWrap.Wrap } }),
  },
})

const page = make(makeSingle("Container"))({
  base: {
    root: {
      backgroundColor: Color.Surface,
      color: Color.Text,
      fontFamily: Font.Body,
      fontSize: TypeSize.Body,
      fontWeight: Weight.Regular,
      lineHeight: leading.normal,
      paddingBlock: Space[8],
      paddingInline: Space[4],
    },
  },
  variants: {
    centered: makeFlag({
      root: {
        alignItems: Align.Center,
        display: Display.Flex,
        flexDirection: FlexDirection.Column,
        justifyContent: Justify.Center,
        textAlign: TextAlign.Center,
      },
    }),
    fullScreen: makeFlag({ root: { minHeight: Viewport.Screen, paddingBottom: Viewport.Bottom } }),
  },
})

export const container = makeOverride(
  page,
  Target,
)({
  base: {
    root: {
      boxSizing: BoxSizing.BorderBox,
      media: { narrow: { paddingInline: Size.Gutter, paddingTop: Space[4] } },
    },
  },
  variants: { fullScreen: { true: { root: { media: { narrow: { paddingBottom: Space[4] } } } } } },
})

export const section = make(makeSingle("Section"))({
  base: { root: { marginInline: Length.Auto, maxWidth: Size.Content, width: Length.Fill } },
  variants: {
    width: variant(Schema.Literals(["access", "profile"]), {
      access: { root: { maxWidth: Size.Access } },
      profile: { root: { maxWidth: Size.Profile } },
    }),
  },
})

const panel = make(makeSingle("Panel"))({
  base: {
    root: {
      backgroundColor: Color.Raised,
      minWidth: Length.Zero,
      padding: Space[5],
      textAlign: TextAlign.Left,
    },
  },
})

export const surface = makeOverride(
  panel,
  Target,
)({
  base: {
    root: {
      borderRadius: Size.Panel,
      boxSizing: BoxSizing.BorderBox,
      media: { narrow: { padding: Size.Gutter } },
    },
  },
})
