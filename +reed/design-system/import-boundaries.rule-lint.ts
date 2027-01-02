import { type AstNode, make } from "@kndwin/reed/RuleLint"
import { String as Str } from "effect"

const internalUI = /^(?:effect\/ui\/kit(?:\/|$)|@weft\/|@throwback\/ui\/)|(?:^|\/)packages\/ui(?:\/|$)/
const application = /^@throwback\/|(?:^|\/)apps\//
const stylesheet = /\.(?:css|scss|less|sass)$/i

export const importBoundaries = make({
  check: ({ filename, report }) => {
    const check = (source?: AstNode) => {
      const value = source?.value ?? source?.quasis?.map((part: AstNode) => part.value.cooked).join("*")

      if (source === undefined || typeof value !== "string") {
        return
      }

      const path = Str.split(value, /[?#]/)[0]

      if (Str.startsWith(filename, "apps/web/") && (internalUI.test(path) || stylesheet.test(path))) {
        report(source, "Use the public components from @throwback/ui.")
      }

      if (Str.startsWith(filename, "packages/ui/") && application.test(path)) {
        report(source, "Keep UI independent of the application.")
      }
    }

    const checkSource = (node: AstNode) => check(node.source)

    return {
      CallExpression(node) {
        if (node.callee.name === "require") {
          check(node.arguments[0])
        }
      },
      ExportAllDeclaration: checkSource,
      ExportNamedDeclaration: checkSource,
      ImportDeclaration: checkSource,
      ImportExpression: checkSource,
      TSExternalModuleReference: (node) => check(node.expression),
      TSImportType: checkSource,
    }
  },
  id: "import-boundaries",
  message: "Respect the public boundary between the web app and @throwback/ui.",
})
