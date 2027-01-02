import { ByteSize, String as Str, pipe } from "effect"

export const requestLimit = ByteSize.kibibytes(64)
export const thumbnailLimit = ByteSize.kibibytes(192)

export const contentType = (header: string | null | undefined) =>
  pipe(Str.split(header ?? "", ";")[0], Str.trim, Str.toLowerCase)

export const authentication = { namespaceId: 8_322_741, simple: { limit: 30, period: 60 } } as const
export const library = { namespaceId: 8_322_742, simple: { limit: 300, period: 60 } } as const
