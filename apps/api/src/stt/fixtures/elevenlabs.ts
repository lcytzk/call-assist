import { frameOf, type FailureScenario, type HttpKeyCheckShape, type ProviderFixture, send } from "./scenario.ts"

/**
 * Scribe v2 Realtime: https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime
 * documents 14 error message types, each `{message_type, error}`; it does not say how a refused handshake or
 * the HTTP key check looks, so those bodies follow the `{detail:{status,message}}` shape of the REST API.
 */
const error = (message_type: string, text: string) => ({ message_type, error: text })
const detail = (status: string, message: string) => JSON.stringify({ detail: { status, message } })

const scenarios: FailureScenario[] = [
  { name: "handshake 401 invalid_api_key", behaviour: { kind: "handshake", status: 401, body: detail("invalid_api_key", "Invalid API key") }, outcome: "fatal", said: ["401", "Invalid API key"] },
  { name: "handshake 429 too many concurrent requests", behaviour: { kind: "handshake", status: 429, body: detail("too_many_concurrent_requests", "Too many concurrent requests") }, outcome: "retry", said: ["429", "Too many concurrent requests"] },
  { name: "handshake 503", behaviour: { kind: "handshake", status: 503, body: detail("service_unavailable", "Service unavailable") }, outcome: "retry", said: ["503", "Service unavailable"] },
  { name: "auth_error frame", behaviour: { kind: "frame", frame: error("auth_error", "Invalid API key") }, at: "greeting", outcome: "fatal", said: ["auth_error", "Invalid API key"] },
  { name: "auth_error frame then TCP drop", behaviour: { kind: "frame", frame: error("auth_error", "Invalid API key"), then: "drop" }, outcome: "fatal", said: ["auth_error", "Invalid API key"] },
  { name: "quota_exceeded frame", behaviour: { kind: "frame", frame: error("quota_exceeded", "You have exceeded your character quota.") }, outcome: "fatal", said: ["quota_exceeded", "exceeded your character quota"] },
  { name: "quota_exceeded frame then TCP drop", behaviour: { kind: "frame", frame: error("quota_exceeded", "You have exceeded your character quota."), then: "drop" }, outcome: "fatal", said: ["quota_exceeded", "exceeded your character quota"] },
  { name: "unaccepted_terms frame then close", behaviour: { kind: "frame", frame: error("unaccepted_terms", "Accept the terms of service first."), then: "close" }, outcome: "fatal", said: ["unaccepted_terms", "Accept the terms of service first."] },
  { name: "invalid_request frame", behaviour: { kind: "frame", frame: error("invalid_request", "Unsupported audio format.") }, outcome: "fatal", said: ["invalid_request", "Unsupported audio format."] },
  { name: "rate_limited frame", behaviour: { kind: "frame", frame: error("rate_limited", "Rate limit exceeded.") }, outcome: "retry", said: ["rate_limited", "Rate limit exceeded."] },
  { name: "rate_limited frame then TCP drop", behaviour: { kind: "frame", frame: error("rate_limited", "Rate limit exceeded."), then: "drop" }, outcome: "retry", said: ["rate_limited", "Rate limit exceeded."] },
  { name: "resource_exhausted frame", behaviour: { kind: "frame", frame: error("resource_exhausted", "Server resources exhausted.") }, outcome: "show", said: ["resource_exhausted", "Server resources exhausted."] },
  { name: "queue_overflow frame", behaviour: { kind: "frame", frame: error("queue_overflow", "Audio queue overflow.") }, outcome: "show", said: ["queue_overflow", "Audio queue overflow."] },
  { name: "generic error frame", behaviour: { kind: "frame", frame: error("error", "Something failed during transcription.") }, outcome: "show", said: ["Something failed during transcription."] },
  { name: "transcriber_error frame then TCP drop", behaviour: { kind: "frame", frame: error("transcriber_error", "Transcriber crashed."), then: "drop" }, outcome: "retry", said: ["transcriber_error", "Transcriber crashed."] },
  { name: "normal close with a reason", behaviour: { kind: "close", code: 1008, reason: "policy violation" }, outcome: "retry", said: ["1008", "policy violation"] },
  { name: "dropped mid-stream with no frame", behaviour: { kind: "drop" }, outcome: "retry" },
]

const httpKeyChecks: HttpKeyCheckShape[] = [
  { name: "200", status: 200, body: { xi_api_key: "x" }, ok: true, contains: ["可用"] },
  { name: "401 invalid_api_key", status: 401, body: { detail: { status: "invalid_api_key", message: "Invalid API key" } }, ok: false, contains: ["key 无效"] },
  { name: "401 missing_permissions still means a valid key", status: 401, body: { detail: { status: "missing_permissions", message: "The API key you used is missing the permission user_read." } }, ok: true, contains: ["key 有效"] },
  { name: "401 quota_exceeded", status: 401, body: { detail: { status: "quota_exceeded", message: "This request exceeds your quota of 10000." } }, ok: false, contains: ["quota_exceeded", "exceeds your quota"] },
  { name: "429", status: 429, body: { detail: { status: "too_many_concurrent_requests", message: "Too many concurrent requests" } }, ok: false, contains: ["429", "Too many concurrent requests"] },
  { name: "500", status: 500, body: { detail: { status: "internal", message: "Something broke" } }, ok: false, contains: ["500", "Something broke"] },
]

export const elevenlabsFixture: ProviderFixture = {
  id: "elevenlabs",
  docs: ["https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime"],
  greet: (connection) => send(connection, { message_type: "session_started", session_id: "s1" }),
  answer: () => {},
  isAudio: (message) => frameOf(message).message_type === "input_audio_chunk",
  scenarios,
  httpKeyChecks,
}
