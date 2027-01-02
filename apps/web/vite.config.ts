import { weft } from "@throwback/ui/vite"
import { defineConfig } from "vite-plus"

export default defineConfig({
  build: {
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: "effect", test: /node_modules\/effect\// }] } },
    },
  },
  plugins: [weft()],
  test: { include: ["src/**/*.test.ts"] },
})
