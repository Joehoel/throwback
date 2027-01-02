import { Context, Effect, Predicate, Redacted, Schema } from "effect"
import { HttpApiError } from "effect/http-api"

export interface OneDriveBindings {
  ONEDRIVE_CLIENT_ID?: string
  ONEDRIVE_CLIENT_SECRET?: string
}

export type Config = {
  clientId: string
  clientSecret: Redacted.Redacted<string>
}

const supplied = Schema.is(Schema.NonEmptyString)

export const configuration = ({ ONEDRIVE_CLIENT_ID, ONEDRIVE_CLIENT_SECRET }: OneDriveBindings) => {
  if (!supplied(ONEDRIVE_CLIENT_ID) || !supplied(ONEDRIVE_CLIENT_SECRET)) {
    return null
  }

  return {
    clientId: ONEDRIVE_CLIENT_ID,
    clientSecret: Redacted.make(ONEDRIVE_CLIENT_SECRET),
  }
}

export class OneDrive extends Context.Service<OneDrive, Config | null>()(
  "@throwback/platform/onedrive/config/OneDrive",
) {}

export const configured = OneDrive.pipe(
  Effect.filterOrFail(Predicate.isNotNull, () => HttpApiError.ServiceUnavailable.make({})),
)
