import { make } from "@kndwin/reed/RuleFileKind"

export const component = make({
  exports: { expected: "PascalCase", functions: /^[A-Z]/ },
  suffix: ".component.ts",
})
