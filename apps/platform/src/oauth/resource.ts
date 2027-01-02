import { prefix } from "@throwback/protocol"
import { Scope } from "@throwback/protocol/security"

export const resourcePath = "/.well-known/oauth-protected-resource" + prefix

export const metadata = ({ method, origin }: { method: string; origin: string }) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=300",
    "Content-Type": "application/json",
  }

  if (method === "HEAD") {
    return new Response(null, { headers })
  }

  if (method !== "GET") {
    return new Response(null, { headers: { Allow: "GET, HEAD" }, status: 405 })
  }

  return Response.json(
    {
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      resource: origin + prefix,
      resource_name: "Throwback API",
      scopes_supported: Scope.literals,
    },
    { headers },
  )
}

export const challenge = (origin: string) =>
  'Bearer realm="Throwback", resource_metadata="' + origin + resourcePath + '"'
