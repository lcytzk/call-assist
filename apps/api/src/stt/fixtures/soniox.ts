import type { FailureScenario, HttpKeyCheckShape, ProviderFixture } from "./scenario.ts"

/**
 * Soniox real-time: https://docs.soniox.com/stt/api-reference/websocket-api (error response shape) and
 * https://docs.soniox.com/api-reference/errors. The server answers `{tokens:[],error_code,error_type,error_message,
 * more_info,request_id}` and "immediately closes the connection". Only the first (config) message is text; audio is binary.
 */
const error = (error_code: number, error_type: string, error_message: string) => ({ tokens: [], error_code, error_type, error_message, more_info: `https://docs.soniox.com/api-reference/errors#${error_type}`, request_id: "r1" })

const BALANCE = error(402, "organization_balance_exhausted", "Organization balance exhausted. Please either add funds manually or enable autopay.")

const scenarios: FailureScenario[] = [
  { name: "handshake 401 (body in the error shape)", behaviour: { kind: "handshake", status: 401, body: JSON.stringify(error(401, "unauthenticated", "Incorrect API key provided.")) }, outcome: "fatal", said: ["401", "Incorrect API key provided."] },
  { name: "handshake 503", behaviour: { kind: "handshake", status: 503, body: JSON.stringify(error(503, "service_unavailable", "Cannot continue request.")) }, outcome: "retry", said: ["503", "Cannot continue request."] },
  { name: "401 unauthenticated then TCP drop", behaviour: { kind: "frame", frame: error(401, "unauthenticated", "Incorrect API key provided. You can get an API key at https://console.soniox.com"), then: "drop" }, outcome: "fatal", said: ["401", "unauthenticated", "Incorrect API key provided."] },
  { name: "402 balance exhausted then close", behaviour: { kind: "frame", frame: BALANCE, then: "close" }, outcome: "fatal", said: ["402", "organization_balance_exhausted", "Organization balance exhausted."] },
  { name: "402 balance exhausted then TCP drop", behaviour: { kind: "frame", frame: BALANCE, then: "drop" }, outcome: "fatal", said: ["402", "organization_balance_exhausted", "Organization balance exhausted."] },
  { name: "402 monthly budget exhausted", behaviour: { kind: "frame", frame: error(402, "project_monthly_budget_exhausted", "Project monthly budget exhausted. Please increase it."), then: "drop" }, outcome: "fatal", said: ["402", "project_monthly_budget_exhausted"] },
  { name: "403 permission_denied", behaviour: { kind: "frame", frame: error(403, "permission_denied", "The API key does not have permission for this product."), then: "drop" }, outcome: "fatal", said: ["403", "permission_denied"] },
  { name: "400 invalid_request", behaviour: { kind: "frame", frame: error(400, "invalid_request", "Invalid language hint."), then: "close" }, outcome: "fatal", said: ["400", "invalid_request", "Invalid language hint."] },
  { name: "408 request_timeout then close", behaviour: { kind: "frame", frame: error(408, "request_timeout", "No message received for 20000 ms (idle_timeout_ms)."), then: "close" }, outcome: "retry", said: ["408", "request_timeout", "idle_timeout_ms"] },
  { name: "429 limit_exceeded then TCP drop", behaviour: { kind: "frame", frame: error(429, "limit_exceeded", "Requests per minute limit for real-time transcription has been exceeded for your project."), then: "drop" }, outcome: "retry", said: ["429", "limit_exceeded", "Requests per minute limit"] },
  { name: "500 internal_error", behaviour: { kind: "frame", frame: error(500, "internal_error", "The server had an error processing your request."), then: "close" }, outcome: "retry", said: ["500", "internal_error", "The server had an error"] },
  { name: "503 service_unavailable then TCP drop", behaviour: { kind: "frame", frame: error(503, "service_unavailable", "Cannot continue request (code 1). Please restart the request."), then: "drop" }, outcome: "retry", said: ["503", "service_unavailable", "Please restart the request."] },
  { name: "normal close with a reason", behaviour: { kind: "close", code: 1011, reason: "internal error" }, outcome: "retry", said: ["1011", "internal error"] },
  { name: "dropped mid-stream with no frame", behaviour: { kind: "drop" }, outcome: "retry" },
]

const httpKeyChecks: HttpKeyCheckShape[] = [
  { name: "200", status: 200, body: { models: [] }, ok: true, contains: ["可用"] },
  { name: "401 unauthenticated", status: 401, body: error(401, "unauthenticated", "Incorrect API key provided."), ok: false, contains: ["key 无效"] },
  { name: "402 balance exhausted", status: 402, body: error(402, "organization_balance_exhausted", "Organization balance exhausted."), ok: false, contains: ["organization_balance_exhausted", "Organization balance exhausted."] },
  { name: "403 permission_denied", status: 403, body: error(403, "permission_denied", "The API key does not have permission for this product."), ok: false, contains: ["403", "does not have permission"] },
  { name: "503", status: 503, body: error(503, "service_unavailable", "Cannot continue request."), ok: false, contains: ["503", "Cannot continue request."] },
]

export const sonioxFixture: ProviderFixture = {
  id: "soniox",
  docs: ["https://docs.soniox.com/stt/api-reference/websocket-api"],
  greet: () => {},
  answer: () => {},
  isAudio: (message) => typeof message !== "string",
  scenarios,
  httpKeyChecks,
}
