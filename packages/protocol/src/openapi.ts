import { Array as Arr, Schema, Record, JsonSchema, MutableHashSet, Predicate, String as Str } from "effect"
import type { OpenApi } from "effect/http-api"

import { exampleId, examples, requests } from "./examples.ts"
import { limit, defaultLimit } from "./pagination.ts"
import { revision } from "./photo.ts"
import { PhotoQuery } from "./photos.ts"
import type { Scope } from "./security.ts"

const parameters = {
  limit: { ...Schema.toJsonSchemaDocument(limit).schema, default: defaultLimit, examples: [25] },
  needsReview: { ...Schema.toJsonSchemaDocument(PhotoQuery.fields.needsReview).schema, examples: [true] },
  revision: { ...Schema.toJsonSchemaDocument(revision).schema, examples: [1] },
}

const hasRequest = Schema.is(Schema.Literals(Record.keys(requests)))
const hasExample = Schema.is(Schema.Literals(Record.keys(examples)))

const describe = (parameter: OpenApi.OpenAPISpecParameter) => {
  const { name, schema } = parameter

  switch (name) {
    case "after":
      return { ...parameter, description: "Use next from the preceding page with the same filters." }
    case "from":
      return {
        ...parameter,
        description: "First day, inclusive.",
        schema: { ...schema, examples: ["2024-08-01"], format: "date" },
      }
    case "before":
      return {
        ...parameter,
        description: "First day to exclude.",
        schema: { ...schema, examples: ["2024-09-01"], format: "date" },
      }
    case "sourceId":
    case "groupId":
    case "id":
      return { ...parameter, schema: { ...schema, examples: [exampleId] } }
    case "limit":
    case "needsReview":
    case "revision":
      return { ...parameter, schema: parameters[name] }
    default:
      return parameter
  }
}

const withExample = (content: OpenApi.OpenApiSpecContent, example: unknown) => ({
  ...content,
  "application/json": { ...content["application/json"], example },
})

const retry = {
  "Retry-After": {
    description: "Seconds to wait before retrying.",
    required: true,
    schema: { minimum: 0, type: "integer" },
  },
}

const challenge = (error: "invalid_token" | "insufficient_scope") => ({
  "WWW-Authenticate": {
    required: true,
    schema: {
      examples: [
        `Bearer realm="Throwback", resource_metadata="https://throwback.dev/.well-known/oauth-protected-resource/api/v1", error="${error}"`,
      ],
      type: "string",
    },
  },
})

export const documentOperation = (operation: Partial<OpenApi.OpenAPISpecOperation>) => {
  const { operationId, requestBody, responses } = operation

  if (operationId === undefined || responses === undefined) {
    return operation
  }

  if (requestBody !== undefined && hasRequest(operationId)) {
    requestBody.content = withExample(requestBody.content, requests[operationId])
  }

  for (const status of [200, 201, 202]) {
    const response = responses[status]

    if (response?.content !== undefined && hasExample(operationId)) {
      response.content = withExample(response.content, examples[operationId])
    }
  }

  responses[401].headers = challenge("invalid_token")

  responses[403].headers = challenge("insufficient_scope")

  responses[429].headers = retry

  responses[503].headers = retry

  return { ...operation, parameters: Arr.map(operation.parameters ?? [], describe) }
}

const openResponse = (schema: unknown): void => {
  if (Arr.isArray(schema)) {
    Arr.forEach(schema, openResponse)
  } else if (Predicate.isObject(schema)) {
    if (schema.type === "object" && schema.additionalProperties === false) {
      schema.additionalProperties = true
    }

    Arr.forEach(Record.values(schema), openResponse)
  }
}

const scopes = {
  "groups:write": "Create, update and remove photo groups",
  "library:read": "Read sources, photo metadata including locations, and groups",
  "metadata:write": "Correct photo titles, locations and orientations",
  "previews:read": "View photo previews",
  "sync:write": "Start source synchronization",
} satisfies Record<Scope, string>

export const documentApi =
  (urls: { authorizationUrl: string; tokenUrl: string }) => (spec: Partial<OpenApi.OpenAPISpec>) => {
    const { components, paths } = spec

    if (components === undefined || paths === undefined) {
      return spec
    }

    Object.assign(components.securitySchemes, {
      oauth: {
        description: "Registered clients only. Use PKCE S256 and the absolute /api/v1 URL as resource.",
        flows: { authorizationCode: { ...urls, scopes } },
        type: "oauth2",
      },
    })

    const inputs = MutableHashSet.empty<string>()

    const onReference = (ref: string) => {
      const name = Str.replace(ref, "#/components/schemas/", "")
      const schema = components.schemas[name]

      if (schema !== undefined && !MutableHashSet.has(inputs, name)) {
        MutableHashSet.add(inputs, name)

        JsonSchema.fromSchemaOpenApi3_1(schema, { onReference })
      }
    }

    for (const path of Record.values(paths)) {
      for (const action of [path.post, path.put, path.patch, path.delete]) {
        for (const media of Record.values(action?.requestBody?.content ?? {})) {
          JsonSchema.fromSchemaOpenApi3_1(media.schema, { onReference })
        }
      }
    }

    for (const [name, schema] of Record.toEntries(components.schemas)) {
      if (!MutableHashSet.has(inputs, name)) {
        openResponse(schema)
      }
    }

    return spec
  }
