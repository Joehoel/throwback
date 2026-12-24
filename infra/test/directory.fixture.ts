import { Array, String as Str } from "effect"

import { Clients } from "../Clients.ts"
import { ClientId, ObjectId } from "../entra/Ids.ts"
import { guid, ok, type Handler } from "./graph.ts"

export const subject = "repo:example@1/test@2"
export const clients = Clients.make({ mcp: ClientId.make(guid(4)), tv: ClientId.make(guid(3)) })

export const target = {
  applicationId: ObjectId.make(guid(1)),
  clients: [clients.tv, clients.mcp],
  environment: "throwback-infra",
  principalId: ObjectId.make(guid(2)),
  subject,
}

export function directory() {
  const writes: Array<string> = []
  const owners = new Set<string>()
  const ownerRefs: Array<unknown> = []
  const grants: Array<object> = []
  const trusts: Array<object> = []

  const handle: Handler = (method, path, body) => {
    if (method === "POST") {
      writes.push(path)

      if (Str.endsWith(path, "federatedIdentityCredentials")) {
        trusts.push(body)
      }

      if (Str.endsWith(path, "appRoleAssignedTo")) {
        grants.push(body)
      }

      if (Str.endsWith(path, "/owners/$ref")) {
        ownerRefs.push(body["@odata.id"])

        owners.add(Str.split(path, "/")[2])

        return ok()
      }

      return Response.json(body, { status: 201 })
    }

    if (path === "/me") {
      return Response.json({ id: guid(9) })
    }

    if (Str.endsWith(path, "ownedObjects")) {
      return Response.json({ value: Array.map([...owners], (id) => ({ id })) })
    }

    if (Str.startsWith(path, "/applications(")) {
      return Response.json({
        appId: Str.includes(path, guid(3)) ? guid(3) : guid(4),
        id: Str.includes(path, guid(3)) ? guid(5) : guid(6),
        signInAudience: "PersonalMicrosoftAccount",
      })
    }

    if (Str.startsWith(path, "/servicePrincipals(")) {
      return Response.json({ id: guid(7) })
    }

    if (Str.endsWith(path, "/owners")) {
      return Response.json({ value: [] })
    }

    const rows = Str.endsWith(path, "appRoleAssignments") ? grants : trusts

    return Response.json({ value: Array.map(rows, (row, index) => ({ ...row, id: guid(10 + index) })) })
  }

  return { grants, handle, ownerRefs, trusts, writes }
}
