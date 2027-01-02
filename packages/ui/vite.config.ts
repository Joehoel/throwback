import { makePlugin } from "@weft/loom/vite"
import { String as Str } from "effect"
import { defineConfig } from "vite-plus"

import { weft } from "./vite.ts"

const engine = weft()
const transform = engine.transform

if (typeof transform === "function") {
  engine.transform = function (code, id, options) {
    return transform.call(this, code, Str.replace(id, /\?v=[\da-f]+$/, ""), options)
  }
}

export default defineConfig({
  optimizeDeps: {
    exclude: ["@weft/loom", "@weft/components", "@weft/theme-shadcn"],
    include: ["effect/ui", "effect/ui/html"],
  },
  plugins: [engine, makePlugin()],
  resolve: { dedupe: ["effect", "@effect/ui-devtools", "react", "react-dom"] },
  test: { include: ["{src,test}/**/*.test.ts"] },
})
