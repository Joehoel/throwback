import nkzw from "@nkzw/oxlint-config/with-sorting"
import { defineConfig } from "oxlint"

export default defineConfig({
  env: nkzw.env,
  extends: [nkzw],
  ignorePatterns: ["node_modules/**", ".alchemy/**"],
})
