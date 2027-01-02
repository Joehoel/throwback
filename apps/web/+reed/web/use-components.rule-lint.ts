import { make } from "@kndwin/reed/RuleLint"

export const useComponents = make({
  check: ({ report }) => ({
    MemberExpression(node) {
      const key = node.property.name ?? node.property.value

      if (
        (["h", "html"].includes(node.object.name) && key !== "props") ||
        (key === "children" && node.parent?.callee === node) ||
        [
          "class",
          "className",
          "classList",
          "attrs",
          "attr",
          "createElement",
          "innerHTML",
          "setAttribute",
        ].includes(key)
      ) {
        report(node)
      }
    },
    Property(node) {
      if (["class", "className"].includes(node.key.name ?? node.key.value)) {
        report(node)
      }
    },
  }),
  id: "use-components",
  message: "Compose @throwback/ui components. Keep elements and classes in packages/ui.",
})
