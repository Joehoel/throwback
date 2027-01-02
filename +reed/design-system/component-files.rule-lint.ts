import { make } from "@kndwin/reed/RuleLint"
import { String as Str, Array as Arr } from "effect"

const companions = (file: string) => {
  if (Str.startsWith(file, "packages/ui/")) {
    return ["recipe", "loom"]
  }

  return ["define", "view", "test"]
}

export const componentFiles = make({
  id: "component-files",
  message: "Keep component files together.",
  tree: ({ files }) => {
    const paths = new Set(files)
    const components = Arr.filter(files, Str.endsWith(".component.ts"))

    return Arr.flatMap(components, (file) =>
      Arr.flatMap(companions(file), (kind) => {
        const path = Str.replace(file, /\.component\.ts$/, `.${kind}.ts`)

        if (paths.has(path)) {
          return []
        }

        return [{ file, message: `Missing ${path}` }]
      }),
    )
  },
})
