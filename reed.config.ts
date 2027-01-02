import { make } from "@kndwin/reed/ReedConfig"

export default make({
  fileKinds: { entries: ["main.ts"], strict: true },
  layout: { features: { isolated: true }, naming: "kebab-case" },
  workspace: { roots: ["apps/web", "packages/ui"], sourceDirs: ["src"] },
})
