import { makeSingle } from "@weft/design-system/kit"
import { make, makeOverride } from "@weft/design-system/recipe"
import {
  Align,
  BorderStyle,
  Display,
  FlexFactor,
  Justify,
  Length,
  Opacity,
  Position,
  TextAlign,
  TextDecoration,
} from "@weft/design-system/style"
import type { Ref } from "@weft/design-system/token"
import { make as variant, makeFlag } from "@weft/design-system/variant"
import type { StyleRule } from "@weft/engine-html-css/rules"
import { BoxSizing, Cursor, OverflowWrap, Target, UserSelect } from "@weft/engine-html-css/web"
import { Schema } from "effect"

import { disabledOpacity, focusRing, leading, press, tokens } from "../theme/contract.token.ts"

const { Color, Duration, Font, Size, Space, TypeSize, Weight } = tokens
const enabled = ":is(:enabled, [href])"
const pressed = enabled + ":active"

const hover = (backgroundColor: Ref<"Color">) => ({
  "(hover: hover) and (pointer: fine)": {
    selectors: { ["&" + enabled + ":hover:not(:active)"]: { backgroundColor } },
  },
})

const primaryHover = { "@media": hover(Color.Highlight) } satisfies StyleRule

const interaction = {
  "@media": {
    ...hover(Color.Hover),
    "(prefers-reduced-motion: no-preference)": {
      selectors: { ["&" + pressed + ":not(:focus-visible)"]: { transform: press.transform } },
      transitionDuration: Duration.Press,
      transitionProperty: "transform",
      transitionTimingFunction: press.easing,
    },
  },
} satisfies StyleRule

const control = make(
  makeSingle("Button", { disabled: ":is(:disabled, [aria-disabled=true]):not([aria-busy=true])", pressed }),
  {
    extend: ["icon", "label", "progress"],
  },
)({
  base: {
    icon: { flexShrink: FlexFactor({ value: 0 }), height: Size.Icon, width: Size.Icon },
    label: { alignItems: Align.Center, display: Display.InlineFlex, gap: Space[2], minWidth: Length.Zero },
    progress: {
      alignItems: Align.Center,
      display: Display.Flex,
      inset: Length.Zero,
      justifyContent: Justify.Center,
      position: Position.Absolute,
    },
    root: {
      alignItems: Align.Center,
      backgroundColor: Color.Clear,
      borderColor: Color.Border,
      borderStyle: BorderStyle.Solid,
      borderWidth: Size.Line,
      color: Color.Text,
      display: Display.InlineFlex,
      fontFamily: Font.Body,
      fontSize: TypeSize.Label,
      fontWeight: Weight.Medium,
      gap: Space[3],
      justifyContent: Justify.Center,
      lineHeight: leading.tight,
      maxWidth: Length.Fill,
      minHeight: Size.Control,
      paddingBlock: Space[3],
      paddingInline: Space[4],
      position: Position.Relative,
      states: { disabled: { opacity: disabledOpacity }, pressed: { backgroundColor: Color.Pressed } },
      textAlign: TextAlign.Center,
      textDecoration: TextDecoration.None,
    },
  },
  variants: {
    busy: makeFlag({
      label: { opacity: Opacity({ value: 0 }) },
      root: { opacity: Opacity({ value: 0.85 }) },
    }),
    full: makeFlag({ root: { width: Length.Fill } }),
    grow: makeFlag({ root: { flexGrow: FlexFactor({ value: 1 }) } }),
    iconOnly: makeFlag({
      root: { minHeight: Size.IconButton, padding: Length.Zero, width: Size.IconButton },
    }),
    tone: variant(Schema.Literals(["secondary", "primary", "quiet", "danger", "row"]), {
      danger: { root: { color: Color.Danger } },
      primary: {
        root: {
          ...primaryHover,
          backgroundColor: Color.Accent,
          borderColor: Color.Clear,
          color: Color.Ink,
          fontSize: TypeSize.Body,
          fontWeight: Weight.Strong,
          paddingBlock: Space[4],
          states: { pressed: { backgroundColor: Color.AccentPressed } },
        },
      },
      quiet: { root: { borderColor: Color.Clear, paddingInline: Space[3] } },
      row: {
        label: { gap: Space[3] },
        root: {
          backgroundColor: Color.Surface,
          borderColor: Color.Clear,
          fontSize: TypeSize.Body,
          justifyContent: Justify.Between,
          lineHeight: leading.normal,
          textAlign: TextAlign.Left,
          width: Length.Fill,
        },
      },
      secondary: { root: { color: Color.Text } },
    }),
  },
})

export const button = makeOverride(
  control,
  Target,
)({
  base: {
    root: {
      ...interaction,
      borderRadius: Size.Pill,
      boxSizing: BoxSizing.BorderBox,
      cursor: Cursor.Pointer,
      overflowWrap: OverflowWrap.Anywhere,
      states: {
        disabled: { cursor: Cursor.NotAllowed },
        focusVisible: focusRing,
      },
      userSelect: UserSelect.None,
    },
  },
  variants: {
    busy: { true: { root: { cursor: Cursor.Default } } },
    tone: {
      row: { root: { borderRadius: Size.Radius, media: { narrow: { paddingInline: Size.Gutter } } } },
    },
  },
})
