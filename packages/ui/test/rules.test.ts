import { vi } from "vite-plus/test"

const { runRuleTests } = await vi.importActual<{
  runRuleTests: (options: { cwd: string }) => Promise<void>
}>("@kndwin/reed/ReedVitest")

await runRuleTests({ cwd: import.meta.dirname })
