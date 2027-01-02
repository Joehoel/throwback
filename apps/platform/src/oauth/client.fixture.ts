import type { ExecutionContext } from "@cloudflare/workers-types"
import { Effect } from "effect"

import worker from "../worker.ts"
import { register } from "./provision.ts"

type Bindings = Parameters<typeof worker.fetch>[1]

export default {
  fetch: (
    request: Request,
    env: Bindings & { OAUTH_KV: NonNullable<Bindings["OAUTH_KV"]> },
    ctx: ExecutionContext,
  ) =>
    new URL(request.url).pathname === "/fixture/client"
      ? Effect.runPromise(register(env, "Executor", "https://client.test/callback"))
      : worker.fetch(request, env, ctx),
}
