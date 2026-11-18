import { OpenApi } from "effect/http-api"
import { Api } from "./api.ts"

/** The OpenAPI document of the REST API, the same one the Worker serves at /v1/openapi.json. The public site builds its API reference from it. */
export const openApiDocument = () => OpenApi.fromApi(Api)
