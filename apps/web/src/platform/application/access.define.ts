import type { Scope } from "@throwback/platform/tokens"
import { Array as Arr, DateTime, flow } from "effect"

export const rights = {
  "groups:write": "Groepen beheren",
  "library:read": "Bronnen, fotogegevens en groepen lezen",
  "metadata:write": "Fotogegevens corrigeren",
  "previews:read": "Fotovoorbeelden bekijken",
  "sync:write": "Synchronisatie starten",
} satisfies Record<Scope, string>

export const date = flow(
  DateTime.fromEpochSeconds,
  DateTime.formatIntl(new Intl.DateTimeFormat("nl-NL", { dateStyle: "medium", timeStyle: "short" })),
)

export const toggleScope = ({ scope, scopes }: { scope: Scope; scopes: ReadonlyArray<Scope> }) => {
  if (scope === "library:read") {
    return scopes
  }

  if (Arr.contains(scopes, scope)) {
    return Arr.filter(scopes, (value) => value !== scope)
  }

  return Arr.append(scopes, scope)
}
