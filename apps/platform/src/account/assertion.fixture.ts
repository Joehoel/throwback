import { isoCBOR } from "@simplewebauthn/server/helpers"
import { Bytes, Effect } from "effect"
import { Signature } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { SqlClient } from "effect/sql/SqlClient"

import { encode, origin, readBody } from "../api.fixture.ts"
import { hash } from "../auth/crypto.ts"
import { RequestOptions } from "../protocol/passkeys.ts"

const readOptions = readBody(RequestOptions)

export const signed = Effect.provide(Signature.layerWebCrypto)

export const assertion = Effect.fnUntraced(function* (id: string, response: Pick<Response, "json">) {
  const { challenge, rpId } = yield* readOptions(response)
  const sql = yield* SqlClient
  const signer = yield* Signature.Signature
  const pair = yield* signer.generateKeyPair(Signature.ed25519)
  const x = yield* Signature.toBytes(pair.publicKey)

  const key = isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 1],
      [3, -8],
      [-1, 6],
      [-2, x],
    ]),
  )

  yield* sql`UPDATE passkeys SET public_key = ${key} WHERE credential_id = ${id}`

  const client = yield* encode({ challenge, origin, type: "webauthn.get" })
  const digest = yield* hash(client)
  const domain = yield* hash(rpId)
  const data = Bytes.concat([domain, new Uint8Array([5, 0, 0, 0, 1])])
  const signature = yield* signer.sign(pair.privateKey, Bytes.concat([data, digest]))

  return {
    clientExtensionResults: {},
    id,
    rawId: id,
    response: {
      authenticatorData: Base64Url.encode(data),
      clientDataJSON: Base64Url.encode(new TextEncoder().encode(client)),
      signature: Base64Url.encode(signature),
    },
    type: "public-key",
  }
})
