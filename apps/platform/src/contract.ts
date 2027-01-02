import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api"

import { account } from "./protocol/account.ts"
import { library } from "./protocol/library-api.ts"
import { oauth } from "./protocol/oauth.ts"
import { onedrive } from "./protocol/onedrive.ts"
import { registration } from "./protocol/registration.ts"
import { authentication } from "./protocol/session.ts"
import { tokens } from "./protocol/tokens.ts"

export { Account, Session } from "./protocol/session.ts"

export { RegistrationRequest } from "./protocol/registration.ts"

export const Health = Schema.Struct({ checkedAt: Schema.Int })

const system = HttpApiGroup.make("system").add(
  HttpApiEndpoint.get("health", "/api/health", {
    error: HttpApiError.ServiceUnavailableNoContent,
    success: Health,
  }),
)

export const api = HttpApi.make("throwback").add(
  system,
  registration,
  authentication,
  account,
  tokens,
  oauth,
  onedrive,
  library,
)
