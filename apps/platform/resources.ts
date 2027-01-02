import { Database as D1Database } from "@alchemy.run/cloudflare/D1"
import { AlchemyContext } from "alchemy/AlchemyContext"
import { protect } from "alchemy/RemovalPolicy"
import { Config, Effect } from "effect"

export const Database = D1Database("Database", { jurisdiction: "eu", migrations: "./migrations" }).pipe(
  protect(),
)

export const domain = "throwback.dev"

export const observability = {
  enabled: true,
  logs: { enabled: true, invocationLogs: true },
  redactQueryString: true,
}

export const sourceBindings = Effect.gen(function* () {
  const context = yield* Effect.serviceOption(AlchemyContext)
  const dev = context._tag === "Some" && context.value.dev

  return {
    AUTH_ORIGIN: dev ? "http://localhost:1337" : `https://${domain}`,
    ...(dev
      ? null
      : {
          ONEDRIVE_CLIENT_ID: Config.NonEmptyString("ONEDRIVE_CLIENT_ID"),
          ONEDRIVE_CLIENT_SECRET: Config.Redacted("ONEDRIVE_CLIENT_SECRET"),
          SOURCE_ENCRYPTION_KEY: Config.Redacted("SOURCE_ENCRYPTION_KEY"),
        }),
  }
})
