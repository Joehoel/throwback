import { Schema } from "effect"

export const Name = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isBetweenLength(1, 64),
  Schema.isPattern(/^[^\p{Cc}\p{Cf}]+$/u),
)

const encoded = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]+$/))
export const CredentialId = encoded.check(Schema.isMaxLength(1364))
const keyType = Schema.Literal("public-key")
const descriptors = Schema.Struct({ id: CredentialId, type: keyType }).pipe(Schema.Array, Schema.mutable)

export const CreationOptions = Schema.Struct({
  attestation: Schema.Literal("none"),
  authenticatorSelection: Schema.Struct({
    requireResidentKey: Schema.Literal(true),
    residentKey: Schema.Literal("required"),
    userVerification: Schema.Literal("required"),
  }),
  challenge: encoded,
  excludeCredentials: descriptors,
  extensions: Schema.Struct({ credProps: Schema.Literal(true) }),
  pubKeyCredParams: Schema.Struct({ alg: Schema.Int, type: keyType }).pipe(Schema.Array, Schema.mutable),
  rp: Schema.Struct({ id: Schema.String, name: Schema.String }),
  timeout: Schema.Int,
  user: Schema.Struct({ displayName: Name, id: encoded, name: Name }),
})

const credential = {
  id: CredentialId,
  rawId: CredentialId,
  type: keyType,
}

export const Attestation = Schema.Struct({
  ...credential,
  clientExtensionResults: Schema.Struct({
    credProps: Schema.optional(Schema.Struct({ rk: Schema.optional(Schema.Boolean) })),
  }),
  response: Schema.Struct({
    attestationObject: encoded,
    clientDataJSON: encoded,
  }),
})

export const RequestOptions = Schema.Struct({
  allowCredentials: descriptors,
  challenge: encoded,
  rpId: Schema.String,
  timeout: Schema.Int,
  userVerification: Schema.Literal("required"),
})

export const Assertion = Schema.Struct({
  ...credential,
  clientExtensionResults: Schema.Struct({}),
  response: Schema.Struct({
    authenticatorData: encoded,
    clientDataJSON: encoded,
    signature: encoded,
    userHandle: Schema.optional(encoded),
  }),
})
