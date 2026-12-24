import landmines from "@interfere/landmines/configs/all.json" with { type: "json" }
import nkzw from "@nkzw/oxlint-config/with-sorting"
import { map } from "effect/Record"
import { defineConfig } from "oxlint"

export default defineConfig({
  env: nkzw.env,
  extends: [nkzw, { ...landmines, rules: map(landmines.rules, () => "error" as const) }],
  ignorePatterns: ["node_modules/**", ".alchemy/**"],
  rules: {
    "landmines/package-scripts": ["error", { names: ["check", "format:check", "lsp"] }],
  },
})
