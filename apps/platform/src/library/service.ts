import { Effect, Function, flow } from "effect"
import type { SqlClient } from "effect/sql/SqlClient"

import { cryptography } from "../auth/crypto.ts"
import type { SyncInput, SyncStep } from "../protocol/sync.ts"
import { sessionAuthority, type AccountSession } from "../sources/session.ts"
import type { LibraryError } from "./boundary.ts"
import { makeLibrary } from "./operations.ts"
import { PhotoSources, type Provider } from "./provider.ts"

export { failure, LibraryError } from "./boundary.ts"

export { StartSync } from "./runs.ts"

export type { Asset, Provider } from "./provider.ts"

type Providers<R> = ReadonlyMap<string, Provider<R>>

const forAccount = (account: AccountSession) => {
  const { sourceState, ...client } = makeLibrary(Effect.succeed(sessionAuthority(account)))
  const local = Effect.provide(cryptography)

  return {
    ...client,
    changeGroup: flow(client.changeGroup, local),
    createGroup: flow(client.createGroup, local),
    sources: sourceState,
    sync: flow(client.sync, local),
    syncStep: flow(client.syncStep, local),
  }
}

interface Library<R> extends Omit<ReturnType<typeof forAccount>, "preview" | "syncStep"> {
  readonly preview: (
    id: string,
    revision: number,
  ) => Effect.Effect<{ image: string | null }, LibraryError, R | SqlClient>
  readonly syncStep: (
    id: string,
    options: typeof SyncInput.Type,
  ) => Effect.Effect<typeof SyncStep.Type, LibraryError, R | SqlClient>
}

export const libraryFor: {
  <R>(adapters: Providers<R>): (account: AccountSession) => Library<R>
  <R>(account: AccountSession, adapters: Providers<R>): Library<R>
} = Function.dual(2, <R>(account: AccountSession, adapters: Providers<R>) => {
  const client = forAccount(account)
  const remote = Effect.provideServiceEffect(PhotoSources, PhotoSources.make(adapters))

  return {
    ...client,
    preview: flow(client.preview, remote),
    syncStep: flow(client.syncStep, remote),
  }
})
