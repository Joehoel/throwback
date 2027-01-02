import { make } from "@kndwin/reed/RuleLint"

const literal =
  /#[a-f\d]{3,8}\b|\d(?:px|rem|em|ms|s|vw|vh|dvh|dvw|vmin|vmax)\b|\b(?:rgba?|hsla?|oklch|var)\(/i

export const tokensOnly = make({
  check: ({ report }) => ({
    Literal(node) {
      if (typeof node.value === "string" && literal.test(node.value)) {
        report(node)
      }
    },
    MemberExpression(node) {
      if (["Px", "Percent"].includes(node.property.name)) {
        report(node)
      }
    },
    TemplateElement(node) {
      if (literal.test(node.value.raw)) {
        report(node)
      }
    },
  }),
  id: "tokens-only",
  message: "Use the typed design tokens in recipes.",
})
