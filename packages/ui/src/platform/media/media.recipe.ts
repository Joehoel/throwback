import { makeSingle } from "@weft/design-system/kit"
import { make, makeOverride } from "@weft/design-system/recipe"
import { Align, Display as Layout, FlexFactor, Justify, Length, TextAlign } from "@weft/design-system/style"
import { make as variant } from "@weft/design-system/variant"
import { Display, Fr, GridTemplate, Min, MinMax, ObjectFit, Repeat, Target } from "@weft/engine-html-css/web"
import { Schema } from "effect"

import { previewColumn, tokens } from "../theme/contract.token.ts"

const { Color, Size, Space, Viewport } = tokens

export const logo = make(makeSingle("Logo"))({
  base: { root: { height: Length.Auto, marginBottom: Space[2], maxWidth: Size.Logo, width: Length.Fill } },
  variants: {
    size: variant(Schema.Literals(["header", "default"]), {
      default: { root: {} },
      header: {
        root: {
          flexGrow: FlexFactor({ value: 1 }),
          marginBottom: Length.Zero,
          maxWidth: Size.HeaderLogo,
          minWidth: Length.Zero,
          width: Viewport.HeaderLogo,
        },
      },
    }),
  },
})

const photos = make(makeSingle("PhotoGrid"))({
  base: { root: { columnGap: Space[2], minWidth: Length.Zero, rowGap: Space[4] } },
})

export const gallery = makeOverride(
  photos,
  Target,
)({
  base: {
    root: {
      display: Display.Grid,
      gridTemplateColumns: GridTemplate({
        value: [
          Repeat({
            count: "auto-fill",
            value: MinMax({
              max: Fr({ value: 1 }),
              min: Min({ value: [Size.PreviewWidth, previewColumn] }),
            }),
          }),
        ],
      }),
    },
  },
})

const image = make(makeSingle("Thumbnail"))({
  base: {
    root: {
      alignItems: Align.Center,
      backgroundColor: Color.Surface,
      display: Layout.Flex,
      height: Size.PreviewHeight,
      justifyContent: Justify.Center,
      minWidth: Length.Zero,
      textAlign: TextAlign.Center,
      width: Length.Fill,
    },
  },
})

export const thumbnail = makeOverride(
  image,
  Target,
)({
  base: { root: { borderRadius: Size.Radius, objectFit: ObjectFit.Cover } },
})
