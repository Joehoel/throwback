import { Length, LineHeight, Opacity } from "@weft/design-system/style"
import { composeTokenKind } from "@weft/design-system/token"
import { make as colors } from "@weft/design-system/token-color"
import { make as durations } from "@weft/design-system/token-duration"
import { make as fonts } from "@weft/design-system/token-font"
import { make as lengths } from "@weft/design-system/token-length"
import { make as shadows } from "@weft/design-system/token-shadow"
import { make as weights } from "@weft/design-system/token-weight"
import { OutlineStyle } from "@weft/engine-html-css/web"
import { Schema } from "effect"

const viewport = composeTokenKind({
  kind: "Length",
  value: Schema.TemplateLiteral([Schema.Finite, Schema.Literals(["vw", "dvh"])]),
})

const Color = colors("tb-color", [
  "surface",
  "raised",
  "accent",
  "highlight",
  "ink",
  "danger",
  "text",
  "muted",
  "border",
  "hover",
  "pressed",
  "accentPressed",
  "focus",
  "pending",
  "success",
  "error",
  "clear",
])

const Space = lengths("tb-space", [1, 2, 3, 4, 5, 6, 8, 10, 12, 16])

const Size = lengths("tb-size", [
  "control",
  "iconButton",
  "icon",
  "indicator",
  "logo",
  "content",
  "line",
  "ring",
  "pill",
  "radius",
  "panel",
  "access",
  "profile",
  "previewWidth",
  "previewHeight",
  "headerLogo",
  "gutter",
])

const Viewport = viewport("tb-viewport", ["screen", "headerLogo", "bottom"])
const Duration = durations("tb-duration", ["press"])
const Font = fonts("tb-font", ["body"])
const TypeSize = lengths("tb-type", ["body", "title", "detail", "label", "display", "smallDisplay"])
const Weight = weights("tb-weight", ["regular", "medium", "strong"])
const Shadow = shadows("tb-shadow", ["indicator"])
export const tokens = { Color, Duration, Font, Shadow, Size, Space, TypeSize, Viewport, Weight }

export const press = {
  easing: "cubic-bezier(0.23, 1, 0.32, 1)",
  transform: "scale(0.97)",
} as const

export const focusRing = {
  outlineColor: Color.Focus,
  outlineOffset: Space[1],
  outlineStyle: OutlineStyle.Solid,
  outlineWidth: Size.Ring,
}

export const leading = { normal: LineHeight({ value: 1.5 }), tight: LineHeight({ value: 1.25 }) }
export const disabledOpacity = Opacity({ value: 0.55 })

export const previewColumn = Length.Percent({ value: 45 })
