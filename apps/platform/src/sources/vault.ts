import { Bytes, Context, Effect, Predicate, Schema } from "effect"
import { Aead, SecureRandom } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { HttpApiError } from "effect/http-api"

const cipher = Aead.aes256Gcm
const utf8 = new TextEncoder()
const unavailable = () => HttpApiError.ServiceUnavailable.make({})

export class SourceKey extends Context.Service<SourceKey, Aead.Key<typeof cipher> | null>()(
  "@throwback/platform/sources/vault/SourceKey",
) {}

const decodeKey = Schema.decodeUnknownEffect(
  Schema.String.check(Schema.isBetweenLength(64, 64)).pipe(Schema.decodeTo(Schema.Uint8ArrayFromHex)),
)

export const sourceKey = (value: string | undefined) =>
  decodeKey(value).pipe(
    Effect.flatMap((bytes) => Aead.key(cipher, bytes)),
    Effect.orElseSucceed(() => null),
  )

const key = SourceKey.pipe(Effect.filterOrFail(Predicate.isNotNull, unavailable))

export const seal = Effect.fn("Sources.seal")(function* (context: string, plain: string) {
  const secret = yield* key
  const random = yield* SecureRandom.SecureRandom
  const aead = yield* Aead.Aead
  const nonce = yield* random.randomBytes(cipher.nonceLength)

  const encrypted = yield* aead
    .encrypt(secret, utf8.encode(plain), { aad: utf8.encode(context), nonce })
    .pipe(Effect.mapError(unavailable))

  return Base64Url.encode(Bytes.concat([nonce, encrypted]))
})

export const open = Effect.fn("Sources.open")(function* (context: string, sealed: string) {
  const secret = yield* key
  const aead = yield* Aead.Aead
  const bytes = yield* Effect.fromResult(Base64Url.decode(sealed)).pipe(Effect.mapError(unavailable))
  const nonce = bytes.subarray(0, cipher.nonceLength)

  const plain = yield* aead
    .decrypt(secret, bytes.subarray(cipher.nonceLength), { aad: utf8.encode(context), nonce })
    .pipe(Effect.mapError(unavailable))

  return new TextDecoder().decode(plain)
})

export const sealed = <S extends Schema.ConstraintCodec<unknown, unknown>>(value: S) => {
  const codec = Schema.fromJsonString(value)
  const encode = Schema.encodeEffect(codec)
  const decode = Schema.decodeUnknownEffect(codec)

  return {
    open: (context: string, text: string) =>
      open(context, text).pipe(Effect.flatMap(decode), Effect.mapError(unavailable)),
    seal: (context: string, data: S["Type"]) =>
      encode(data).pipe(
        Effect.mapError(unavailable),
        Effect.flatMap((text) => seal(context, text)),
      ),
  }
}
