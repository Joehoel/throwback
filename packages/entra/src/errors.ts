import { Schema } from "effect"

export class RegistrationMissing extends Schema.TaggedError<
  RegistrationMissing,
  { readonly brand: unique symbol }
>()("Entra.RegistrationMissing", { app: Schema.String }) {
  get message() {
    return `Cannot find ${this.app} in this tenant. Check the tenant and client ID.`
  }
}

export class RegistrationConflict extends Schema.TaggedError<
  RegistrationConflict,
  { readonly brand: unique symbol }
>()("Entra.RegistrationConflict", {
  app: Schema.String,
  reason: Schema.Literals(["audience", "permissions", "identity", "redirect"]),
}) {
  get message() {
    switch (this.reason) {
      case "audience":
        return `Unexpected account type for ${this.app}.`
      case "permissions":
        return `Review unexpected permissions on ${this.app} before adopting it.`
      case "identity":
        return `Refusing to take over ${this.app}. Check its identity.`
      case "redirect":
        return `Review unexpected redirect URIs or implicit grants on ${this.app}.`
    }
  }
}

export class UnsafeDeployment extends Schema.TaggedError<
  UnsafeDeployment,
  { readonly brand: unique symbol }
>()("Entra.UnsafeDeployment", { message: Schema.String }) {}
