import { Data } from "effect"

export class SetupError extends Data.TaggedError("Throwback.SetupError")<{ message: string }> {}

export class RegistrationMissing extends Data.TaggedError("Entra.RegistrationMissing")<{ app: string }> {
  get message() { return `Cannot find ${this.app} in this tenant. Check the tenant and client ID.` }
}

export class RegistrationConflict extends Data.TaggedError("Entra.RegistrationConflict")<{
  app: string
  reason: "audience" | "permissions" | "identity" | "reserved"
}> {
  get message() {
    switch (this.reason) {
      case "audience": return `Unexpected account type for ${this.app}.`
      case "permissions": return `Review unexpected permissions on ${this.app} before adopting it.`
      case "identity": return `Refusing to take over ${this.app}. Check its identity.`
      case "reserved": return "TV and MCP require separate registrations."
    }
  }
}

export class UnsafeDeployment extends Data.TaggedError("Entra.UnsafeDeployment")<{ message: string }> {}
