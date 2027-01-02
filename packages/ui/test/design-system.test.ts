import { NodeServices } from "@effect/platform-node"
import { expect, layer } from "@effect/vitest"
import { Array as Arr, Effect, FileSystem, Path, String as Str } from "effect"

const files = Effect.fnUntraced(function* (directory: URL) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* path.fromFileUrl(directory)
  const src = path.join(root, "src")
  const names = yield* fs.readDirectory(src, { recursive: true })

  return {
    read: (file: string) => fs.readFileString(path.join(root, file)),
    stylesheets: Arr.filter(names, (file) => /\.(css|scss|sass|less)$/.test(file)),
  }
})

layer(NodeServices.layer)((it) => {
  it.effect("keeps all UI styling in typed recipes except for the document background and margin reset", () =>
    Effect.gen(function* () {
      const ui = yield* files(new URL("../", import.meta.url))
      const [reset] = ui.stylesheets

      expect(ui.stylesheets).toEqual(["platform/theme/base.css"])

      const css = yield* ui.read("src/" + reset)
      const rules = Str.replaceAll(css, /\s+/g, " ")

      expect(Str.trim(rules)).toBe(
        ":root { background-color: var(--tb-color-surface); color-scheme: dark; } body { margin: 0; }",
      )
    }),
  )

  it.effect("keeps the web entry point free of stylesheets and inline styles", () =>
    Effect.gen(function* () {
      const web = yield* files(new URL("../../../apps/web/", import.meta.url))
      const html = yield* web.read("index.html")

      expect(html).not.toMatch(/<style\b|\sstyle\s*=|<link\b[^>]*\bstylesheet\b/i)
      expect(web.stylesheets).toEqual([])
    }),
  )
})
