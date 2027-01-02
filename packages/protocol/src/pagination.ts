import { Schema } from "effect"

export const defaultLimit = 50
export const limit = Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: 1 }))
