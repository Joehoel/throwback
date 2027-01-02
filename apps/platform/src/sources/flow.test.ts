import { expect } from "@effect/vitest"
import { Effect, Layer, String as Str } from "effect"
import { Aead } from "effect/crypto"
import { Base64Url } from "effect/encoding"

import { cryptography } from "../auth/crypto.ts"
import { it as test, checkRows } from "../data/database.fixture.ts"
import { createAccount } from "../data/sessions.fixture.ts"
import { logout } from "../data/sessions.ts"
import { claim, issue } from "./flow.ts"
import { find, rotate, connectionsFor, type Link } from "./links.ts"
import type { SourceSession } from "./session.ts"
import { open, seal, SourceKey, sourceKey } from "./vault.ts"

const vault = Layer.merge(
  Layer.effect(SourceKey, sourceKey(Str.repeat("ab", 32))),
  Aead.layerWebCrypto.pipe(Layer.provideMerge(cryptography)),
)

const state = Str.repeat("n", 43)
const verifier = Str.repeat("v", 43)

const example = (session: SourceSession, id: string) =>
  ({
    accountId: session.accountId,
    collectionId: null,
    collectionName: null,
    credentials: Str.repeat("sealed-credential", 4),
    expiresAt: 2_000_000_000,
    externalId: "remote-" + id,
    id: Str.repeat(id, 43),
    provider: session.provider,
  }) satisfies Link

test.layer(vault)((it) => {
  it.effect(
    "isolates pending OAuth grants, collections and disconnects by provider and by account",
    ({ withDatabase }) =>
      Effect.gen(function* () {
        const a = yield* createAccount("a")

        const b = yield* createAccount("b")

        const one = { accountId: a.accountId, provider: "onedrive", token: a.sessionHash }
        const two = { ...one, provider: "example" }
        const other = { accountId: b.accountId, provider: "onedrive", token: b.sessionHash }

        yield* Effect.gen(function* () {
          yield* issue(one, state, verifier)

          yield* issue(two, "second", verifier)

          yield* issue(other, "third", verifier)

          expect((yield* Effect.flip(claim(two, state)))._tag).toBe("Forbidden")
          expect((yield* Effect.flip(claim(other, state)))._tag).toBe("Forbidden")

          const first = yield* claim(one, state)

          expect(first.verifier).toBe(verifier)
          expect((yield* Effect.flip(claim(one, state)))._tag).toBe("Forbidden")

          const link = example(one, "a")

          const connections = yield* connectionsFor(one)

          yield* first.finish(link)

          const second = yield* claim(two, "second")
          const third = yield* claim(other, "third")

          yield* second.finish(example(two, "b"))

          yield* third.finish(example(other, "c"))

          yield* connections.select(link, { id: "album", name: "Camera" })

          expect((yield* find(one))?.collectionName).toBe("Camera")
          expect((yield* find(two))?.collectionName).toBeNull()

          yield* issue(two, "new", verifier)

          yield* connections.unlink

          const disconnected = yield* find(one)

          expect(disconnected).toBeNull()

          const secondLink = yield* find(two)

          expect(secondLink).toEqual(example(two, "b"))

          const otherLink = yield* find(other)

          expect(otherLink).toEqual(example(other, "c"))
          expect((yield* claim(two, "new")).verifier).toBe(verifier)

          const rotated = yield* rotate(link, Str.repeat("encrypted", 10), 30)

          expect(rotated).toBe(false)
        }).pipe(Effect.scoped)
      }).pipe(withDatabase),
  )

  it.effect(
    "a late callback cannot restore a disconnected source or survive a new flow, sign-out or session expiry",
    ({ db, withDatabase }) =>
      Effect.gen(function* () {
        const { accountId, sessionHash: token } = yield* createAccount("d")

        const session = { accountId, provider: "onedrive", token }
        const link = example(session, "d")

        yield* Effect.gen(function* () {
          yield* issue(session, state, verifier)

          const pending = yield* claim(session, state)

          const connections = yield* connectionsFor(session)

          yield* connections.unlink

          expect((yield* Effect.flip(pending.finish(link)))._tag).toBe("Conflict")

          yield* issue(session, "old", verifier)

          yield* issue(session, "new", verifier)

          expect((yield* Effect.flip(claim(session, "old")))._tag).toBe("Forbidden")

          yield* db`UPDATE source_authorizations SET expires_at = 1`

          expect((yield* Effect.flip(claim(session, "new")))._tag).toBe("Forbidden")

          yield* issue(session, "active", verifier)

          const last = yield* claim(session, "active")

          yield* logout(token)

          expect((yield* Effect.flip(last.finish(link)))._tag).toBe("Conflict")
        }).pipe(Effect.scoped)

        yield* checkRows("photo_connections", 0)

        yield* checkRows("source_authorizations", 0)
      }).pipe(withDatabase),
  )

  it.effect(
    "releases a claimed grant on interruption without consuming a replacement grant",
    ({ withDatabase }) =>
      Effect.gen(function* () {
        const { accountId, sessionHash: token } = yield* createAccount("e")

        const session = { accountId, provider: "onedrive", token }

        yield* issue(session, state, verifier)

        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* claim(session, state)

            yield* issue(session, "next", verifier)
          }),
        )

        yield* checkRows("source_authorizations", 1)

        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* claim(session, "next")

            return yield* Effect.interrupt
          }),
        ).pipe(Effect.exit)

        yield* checkRows("source_authorizations", 0)
      }).pipe(withDatabase),
  )

  it.effect("reads existing Web Crypto envelopes and keeps new envelopes readable by earlier workers", () =>
    Effect.gen(function* () {
      const secret = yield* Effect.promise(() =>
        crypto.subtle.importKey("raw", new Uint8Array(32).fill(0xab), "AES-GCM", false, [
          "encrypt",
          "decrypt",
        ]),
      )

      const context = "example:owner"
      const utf8 = new TextEncoder()
      const additionalData = utf8.encode(context)
      const iv = crypto.getRandomValues(new Uint8Array(12))

      const encrypted = yield* Effect.promise(() =>
        crypto.subtle.encrypt({ additionalData, iv, name: "AES-GCM" }, secret, utf8.encode(verifier)),
      )

      const previous = Base64Url.encode(new Uint8Array([...iv, ...new Uint8Array(encrypted)]))

      const restored = yield* open(context, previous)

      expect(restored).toBe(verifier)

      const current = yield* seal(context, verifier)

      const decoded = yield* Effect.fromResult(Base64Url.decode(current))
      const bytes = new Uint8Array(decoded)

      const plain = yield* Effect.promise(() =>
        crypto.subtle.decrypt(
          { additionalData, iv: bytes.slice(0, 12), name: "AES-GCM" },
          secret,
          bytes.slice(12),
        ),
      )

      expect(new TextDecoder().decode(plain)).toBe(verifier)
    }),
  )

  it.effect("uses fresh nonces and rejects a different provider, purpose, key or damaged ciphertext", () =>
    Effect.gen(function* () {
      const a = yield* seal("example:owner", verifier)
      const b = yield* seal("example:owner", verifier)

      expect(a).not.toEqual(b)
      expect(a).not.toContain(verifier)

      const plain = yield* open("example:owner", a)

      expect(plain).toEqual(verifier)
      expect((yield* Effect.flip(open("other:owner", a)))._tag).toBe("ServiceUnavailable")
      expect((yield* Effect.flip(open("example:owner", Str.slice(a, 2))))._tag).toBe("ServiceUnavailable")

      const wrong = open("example:owner", a).pipe(
        Effect.provideServiceEffect(SourceKey, sourceKey(Str.repeat("cc", 32))),
      )

      expect((yield* Effect.flip(wrong))._tag).toBe("ServiceUnavailable")
    }),
  )
})
