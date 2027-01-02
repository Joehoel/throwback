import landmines from "@interfere/landmines/configs/all.json" with { type: "json" }
import nkzw from "@nkzw/oxlint-config/vite-plus/with-sorting"
import { map } from "effect/Record"
import { defineConfig } from "vite-plus"

const ignorePatterns = ["android/**", "artwork/**", "docs/**", ".github/**"]

const cache = { input: [{ auto: true }, "bun.lock"] }
const check = "effect-tsgo vp check --deny-warnings --continue-on-error"
const openapi = { cache: false, command: "bun script/openapi.ts", cwd: "packages/protocol" }
const reed = "bun run reed check"
const design = [reed, "vp test run packages/ui"]

export default defineConfig({
  fmt: {
    ignorePatterns: [...ignorePatterns, "packages/protocol/openapi.json"],
    printWidth: 110,
    semi: false,
    sortImports: true,
  },
  lint: {
    env: nkzw.env,
    extends: [nkzw, { ...landmines, rules: map(landmines.rules, () => "error" as const) }],
    ignorePatterns,
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    overrides: [
      {
        files: ["apps/web/src/**/*.ts", "packages/ui/src/**/*.ts"],
        rules: { "no-ternary": "error" },
      },
    ],
    rules: {
      "landmines/package-scripts": ["error", { allow: { "package.json": 1 }, names: ["check", "lsp"] }],
      "vite-plus/prefer-vite-plus-imports": "error",
      "vite-plus/vitest-matcher-types": "error",
    },
  },
  run: {
    tasks: {
      "check-openapi": openapi,
      deploy: { cache: false, command: "bun run alchemy deploy --stage test", cwd: "apps/platform" },
      design: { cache: false, command: design },
      dev: { cache: false, command: "bun run alchemy dev", cwd: "apps/platform" },
      loom: { cache: false, command: "vp dev", cwd: "packages/ui" },
      openapi: { ...openapi, command: openapi.command + " --write" },
      verify: { cache, command: [check, reed, "vp test run"], dependsOn: ["check-openapi"] },
      "verify-library": { cache: false, command: "bun verify-library.run.ts", cwd: "apps/platform" },
    },
  },
  staged: {
    "{[+]reed/**,apps/**,packages/**,.vite-hooks/**,*.{ts,mjs,json,md,lock}}": () => [
      "vp run check-openapi",
      check,
      ...design,
    ],
  },
  test: {
    projects: [
      "apps/web/vite.config.ts",
      "packages/ui/vite.config.ts",
      {
        test: {
          exclude: ["apps/web/**", "packages/ui/**", "**/node_modules/**"],
          include: ["{apps,packages}/**/*.test.ts"],
          maxWorkers: "50%",
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
})
