import { Effect, Layer, Schema } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { Hex } from "effect/encoding"

export const cryptography = Layer.merge(Digest.layerWebCrypto, SecureRandom.layerWebCrypto)

export const isToken = Schema.is(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/)))

const utf8 = new TextEncoder()

export const hash = (token: string) =>
  Digest.Digest.use((digest) => digest.digest(Digest.sha256, utf8.encode(token)))

export const identifier = SecureRandom.SecureRandom.use((random) => random.uuidV4({ format: "bytes" })).pipe(
  Effect.map(Hex.encode),
)
