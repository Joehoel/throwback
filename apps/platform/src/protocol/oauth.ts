import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

export const oauth = HttpApiGroup.make("oauth").add(HttpApiEndpoint.get("authorize", "/oauth/authorize"))
