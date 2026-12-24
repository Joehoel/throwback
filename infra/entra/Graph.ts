import { DEFAULT_API_BASE_URL } from "@distilled.cloud/microsoft/Credentials"
import { Schema } from "effect"

const privilegedRoleAdministrator = "e8611ab8-c189-46e8-94e1-60213ab1f814"
const globalAdministrator = "62e90394-69f5-4237-9190-012177145e10"

export const Graph = {
  apiBaseUrl: DEFAULT_API_BASE_URL,
  appId: "00000003-0000-0000-c000-000000000000",
  applicationReadWriteOwnedBy: { id: "18a4783c-866b-4cc7-a460-3d5e5662c884", type: "Role" },
  filesRead: { id: "10465720-29dd-4523-a11a-6a75c743c9d9", type: "Scope" },
  filesReadWrite: { id: "5c28f0bf-8a70-41f1-8ab2-9032436ddb65", type: "Scope" },
  isBootstrapRole: Schema.is(Schema.Literals([privilegedRoleAdministrator, globalAdministrator])),
  scopePrefix: new URL(DEFAULT_API_BASE_URL).origin + "/",
} as const
