import { makeSingle } from "@weft/design-system/kit"
import { make, makeOverride } from "@weft/design-system/recipe"
import {
  Align,
  BorderStyle,
  Display,
  FlexDirection,
  FlexFactor,
  FlexWrap,
  Length,
  TextAlign,
} from "@weft/design-system/style"
import { makeFlag } from "@weft/design-system/variant"
import { BoxSizing, Target } from "@weft/engine-html-css/web"

import { disabledOpacity, focusRing, leading, tokens } from "../theme/contract.token.ts"

const { Color, Font, Size, Space, TypeSize, Weight } = tokens

const fields = make(makeSingle("Form"))({
  base: {
    root: {
      display: Display.Flex,
      flexDirection: FlexDirection.Column,
      gap: Space[4],
      margin: Length.Zero,
      minWidth: Length.Zero,
      width: Length.Fill,
    },
  },
  variants: {
    inline: makeFlag({
      root: {
        alignItems: Align.End,
        flexDirection: FlexDirection.Row,
        flexWrap: FlexWrap.Wrap,
        gap: Space[3],
      },
    }),
  },
})

export const form = makeOverride(
  fields,
  Target,
)({
  variants: {
    inline: {
      true: {
        root: {
          media: {
            narrow: {
              alignItems: Align.Stretch,
              flexDirection: FlexDirection.Column,
              flexWrap: FlexWrap.NoWrap,
            },
          },
        },
      },
    },
  },
})

const textField = make(makeSingle("TextField", { disabled: ":disabled", invalid: "[aria-invalid=true]" }))({
  base: {
    root: {
      backgroundColor: Color.Hover,
      borderColor: Color.Border,
      borderStyle: BorderStyle.Solid,
      borderWidth: Size.Line,
      color: Color.Text,
      fontFamily: Font.Body,
      fontSize: TypeSize.Body,
      fontWeight: Weight.Regular,
      lineHeight: leading.normal,
      margin: Length.Zero,
      minHeight: Size.Control,
      minWidth: Length.Zero,
      paddingBlock: Space[2],
      paddingInline: Space[4],
    },
  },
})

export const label = make(makeSingle("TextFieldLabel"))({
  base: {
    root: {
      color: Color.Text,
      display: Display.Flex,
      flexDirection: FlexDirection.Column,
      flexGrow: FlexFactor({ value: 1 }),
      fontFamily: Font.Body,
      fontSize: TypeSize.Detail,
      fontWeight: Weight.Medium,
      gap: Space[2],
      minWidth: Length.Zero,
      textAlign: TextAlign.Left,
    },
  },
})

export const field = makeOverride(
  textField,
  Target,
)({
  base: {
    root: {
      borderRadius: Size.Radius,
      boxSizing: BoxSizing.BorderBox,
      states: {
        disabled: { opacity: disabledOpacity },
        focusVisible: focusRing,
        invalid: { borderColor: Color.Error },
      },
    },
  },
})

export const choice = make(makeSingle("Choice"))({
  base: {
    root: {
      alignItems: Align.Center,
      color: Color.Text,
      display: Display.Flex,
      fontFamily: Font.Body,
      fontSize: TypeSize.Detail,
      fontWeight: Weight.Medium,
      gap: Space[2],
      minHeight: Size.Control,
    },
  },
})
