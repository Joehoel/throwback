import { Data } from "effect"

export class SetupError extends Data.TaggedError("Throwback.SetupError")<{ message: string }> {}
