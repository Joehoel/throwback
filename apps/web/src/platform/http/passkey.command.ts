import { browserSupportsWebAuthn, startAuthentication, WebAuthnAbortService } from "@simplewebauthn/browser"
import type { RequestOptions } from "@throwback/platform/passkeys"
import { Effect } from "effect"

export const promptPasskey = <A>(operation: () => Promise<A>) =>
  Effect.suspend(() => {
    if (!browserSupportsWebAuthn()) {
      return Effect.fail("Deze browser ondersteunt geen passkeys. Open Throwback in een recente browser.")
    }

    return Effect.tryPromise({
      catch: (cause) => {
        if (cause instanceof Error && cause.name === "InvalidStateError") {
          return "Deze passkey bestaat al. Kies een ander apparaat of een andere wachtwoordmanager."
        }

        if (cause instanceof Error && cause.name === "NotSupportedError") {
          return "Op dit apparaat kun je geen passkey gebruiken. Probeer een ander apparaat."
        }

        return "De verificatie is geannuleerd of verlopen. Probeer het opnieuw."
      },
      try: operation,
    }).pipe(Effect.onInterrupt(() => Effect.sync(() => WebAuthnAbortService.cancelCeremony())))
  })

export const confirmPasskey = (optionsJSON: typeof RequestOptions.Type) =>
  promptPasskey(() => startAuthentication({ optionsJSON }))
