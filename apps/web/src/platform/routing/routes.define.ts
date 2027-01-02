import { RequestId } from "@throwback/platform/oauth"
import { ItemId, Month } from "@throwback/platform/onedrive"
import { CredentialId } from "@throwback/platform/passkeys"
import { Schema } from "effect"
import { Route } from "effect/ui"

export const Routes = Route.union({
  Account: Route.make("/account"),
  Apps: Route.make("/account/apps"),
  ChangeName: Route.make("/account/name"),
  Consent: Route.make("/connect/:id", { params: { id: RequestId } }),
  Login: Route.make("/"),
  NewPasskey: Route.make("/account/passkeys/new"),
  NotFound: Route.make("/*"),
  OneDrive: Route.make("/account/onedrive", {
    search: {
      month: Schema.optional(Month),
      result: Schema.optional(
        Schema.Literals(["linked", "cancelled", "failed", "different", "disconnected", "selected"]),
      ),
    },
  }),
  OneDriveDisconnect: Route.make("/account/onedrive/disconnect"),
  OneDriveFolders: Route.make("/account/onedrive/folders", { search: { id: Schema.optional(ItemId) } }),
  Passkey: Route.make("/account/passkeys/:id/edit", { params: { id: CredentialId } }),
  Register: Route.make("/register"),
  Sessions: Route.make("/account/sessions"),
  Status: Route.make("/status"),
  Tokens: Route.make("/account/tokens"),
})

export const Guest = Routes.subset(["Login", "Register"])
export const Member = Routes.subset(["Account", "ChangeName", "NewPasskey", "Passkey", "Sessions"])

export const Drive = Routes.subset(["OneDrive", "OneDriveFolders", "OneDriveDisconnect"])
export const Protected = Schema.Union([Member, Drive, Routes.subset(["Apps", "Consent", "Tokens"])])

export const titles = {
  Account: "Account",
  Apps: "Gekoppelde apps",
  ChangeName: "Naam wijzigen",
  Consent: "App koppelen",
  Login: "Inloggen",
  NewPasskey: "Passkey toevoegen",
  NotFound: "Pagina niet gevonden",
  OneDrive: "OneDrive",
  OneDriveDisconnect: "OneDrive loskoppelen",
  OneDriveFolders: "Fotomap kiezen",
  Passkey: "Passkey beheren",
  Register: "Account aanmaken",
  Sessions: "Sessies",
  Status: "Systeemstatus",
  Tokens: "API-tokens",
} satisfies Record<(typeof Routes.Type)["_tag"], string>
