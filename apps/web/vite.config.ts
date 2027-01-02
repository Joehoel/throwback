import { weft } from "@throwback/ui/vite"
import { defineConfig } from "vite-plus"

export default defineConfig({
  plugins: [weft()],
  test: { include: ["src/**/*.test.ts"] },
})
