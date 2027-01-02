import { make } from "@kndwin/reed/RuleLint"

export const noInlineStyle = make({
  check: ({ report }) => ({
    CallExpression(node) {
      if (
        ["attr", "setAttribute"].includes(node.callee.property?.name) &&
        node.arguments[0]?.value === "style"
      ) {
        report(node)
      }
    },
    MemberExpression(node) {
      if ((node.property.name ?? node.property.value) === "style") {
        report(node)
      }
    },
    Property(node) {
      if ((node.key.name ?? node.key.value) === "style") {
        report(node)
      }
    },
  }),
  id: "no-inline-style",
  message: "Move styles to a typed recipe in @throwback/ui.",
})
