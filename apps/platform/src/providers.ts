import type { KVNamespace } from "@cloudflare/workers-types"
import { Context, Effect, Layer } from "effect"
import { Aead } from "effect/crypto"
import { FetchHttpClient, HttpClient } from "effect/http"

import { cryptography } from "./auth/crypto.ts"
import { Origin } from "./auth/policy.ts"
import { PhotoSources } from "./library/provider.ts"
import { OAuthStorage } from "./oauth/server.ts"
import { configuration, OneDrive, type OneDriveBindings } from "./onedrive/config.ts"
import { oneDriveProvider } from "./onedrive/provider.ts"
import { SourceKey, sourceKey } from "./sources/vault.ts"

export interface ProviderBindings extends OneDriveBindings {
  AUTH_ORIGIN?: string
  OAUTH_KV?: KVNamespace
  SOURCE_ENCRYPTION_KEY?: string
}

const adapters = Layer.effect(PhotoSources, PhotoSources.make(new Map([["onedrive", oneDriveProvider]])))
const vault = Aead.layerWebCrypto.pipe(Layer.provideMerge(cryptography))

export const providers = (env: ProviderBindings) => {
  const config = Layer.effectContext(
    Effect.gen(function* () {
      const key = yield* sourceKey(env.SOURCE_ENCRYPTION_KEY)

      return Context.make(SourceKey, key).pipe(
        Context.add(Origin, env.AUTH_ORIGIN ?? ""),
        Context.add(OAuthStorage, env.OAUTH_KV),
        Context.add(FetchHttpClient.RequestInit, { credentials: "omit", redirect: "manual" }),
        Context.add(HttpClient.TracerDisabledWhen, () => true),
        Context.add(OneDrive, key === null ? null : configuration(env)),
      )
    }),
  )

  return adapters.pipe(Layer.provideMerge([config, vault, FetchHttpClient.layer]))
}
