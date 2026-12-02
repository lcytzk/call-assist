import { frameOf, type FailureScenario, type HttpKeyCheckShape, type ProviderFixture, send } from "./scenario.ts"

/**
 * Qwen3-ASR-Flash-Realtime: https://www.alibabacloud.com/help/en/model-studio/qwen-asr-realtime-api (events),
 * https://www.alibabacloud.com/help/en/model-studio/error-code (codes and messages).
 * Account problems arrive as a bare `{code,message,request_id}` frame with no `type`, and the server then drops
 * the TCP connection without a close frame (observed with Arrearage: the client sees 1006).
 */
const bare = (code: string, message: string) => ({ code, message, request_id: "6e0f7c7e-0000-0000-0000-000000000000" })
const typed = (type: string, code: string, message: string) => ({ type: "error", event_id: "event_x", error: { type, code, message } })
const handshakeBody = (code: string, message: string) => JSON.stringify(bare(code, message))

const ARREARAGE = bare("Arrearage", "Access denied, please make sure your account is in good standing.")
const THROTTLED = bare("Throttling.RateQuota", "Requests rate limit exceeded, please try again later.")

/** The error shapes every DashScope realtime model shares. */
export const dashscopeScenarios: FailureScenario[] = [
  { name: "handshake 401 InvalidApiKey", behaviour: { kind: "handshake", status: 401, body: handshakeBody("InvalidApiKey", "Invalid API-key provided.") }, outcome: "fatal", said: ["401", "Invalid API-key provided."], keyCheck: ["InvalidApiKey"] },
  { name: "handshake 403 AccessDenied", behaviour: { kind: "handshake", status: 403, body: handshakeBody("AccessDenied", "Access denied.") }, outcome: "fatal", said: ["403", "Access denied."], keyCheck: ["403", "AccessDenied"] },
  { name: "handshake 429 throttled", behaviour: { kind: "handshake", status: 429, body: handshakeBody("Throttling.RateQuota", "Requests rate limit exceeded, please try again later.") }, outcome: "retry", said: ["429", "Requests rate limit exceeded"], keyCheck: ["429"] },
  { name: "handshake 503", behaviour: { kind: "handshake", status: 503, body: handshakeBody("ServiceUnavailable", "The service is temporarily unavailable.") }, outcome: "retry", said: ["503", "temporarily unavailable"], keyCheck: ["503"] },
  { name: "Arrearage frame, connection kept open", behaviour: { kind: "frame", frame: ARREARAGE }, at: "greeting", outcome: "fatal", said: ["Arrearage", "欠费"], keyCheck: ["Arrearage", "欠费"] },
  { name: "Arrearage frame then TCP drop (1006)", behaviour: { kind: "frame", frame: ARREARAGE, then: "drop" }, at: "greeting", outcome: "fatal", said: ["Arrearage", "欠费"], keyCheck: ["Arrearage", "欠费"] },
  { name: "Arrearage frame when audio arrives, then TCP drop", behaviour: { kind: "frame", frame: ARREARAGE, then: "drop" }, outcome: "fatal", said: ["Arrearage", "欠费"], keyCheck: ["Arrearage", "欠费"] },
  { name: "bare InvalidApiKey frame then drop", behaviour: { kind: "frame", frame: bare("InvalidApiKey", "Invalid API-key provided."), then: "drop" }, outcome: "fatal", said: ["InvalidApiKey", "Invalid API-key provided."], keyCheck: ["InvalidApiKey"] },
  { name: "bare AccessDenied frame (model not activated) then drop", behaviour: { kind: "frame", frame: bare("AccessDenied", "Access to model denied. Please make sure you are eligible for using the model."), then: "drop" }, outcome: "fatal", said: ["AccessDenied", "eligible for using the model"], keyCheck: ["AccessDenied"] },
  { name: "bare allocation quota frame then drop", behaviour: { kind: "frame", frame: bare("Throttling.AllocationQuota", "Your current quota is 0."), then: "drop" }, outcome: "fatal", said: ["Throttling.AllocationQuota", "Your current quota is 0."], keyCheck: ["Throttling.AllocationQuota"] },
  { name: "bare rate-limit frame then drop", behaviour: { kind: "frame", frame: THROTTLED, then: "drop" }, outcome: "retry", said: ["Throttling.RateQuota", "Requests rate limit exceeded, please try again later."], keyCheck: ["Throttling.RateQuota"] },
  { name: "bare InternalError frame then drop", behaviour: { kind: "frame", frame: bare("InternalError", "An internal error has occurred, please try again later."), then: "drop" }, outcome: "retry", said: ["InternalError", "internal error has occurred"], keyCheck: ["InternalError"] },
  { name: "bare unknown-code frame then drop", behaviour: { kind: "frame", frame: bare("SomethingNew", "A reason nobody has documented yet."), then: "drop" }, outcome: "retry", said: ["SomethingNew", "A reason nobody has documented yet."], keyCheck: ["SomethingNew"] },
  { name: "typed error frame, invalid key", behaviour: { kind: "frame", frame: typed("invalid_request_error", "invalid_api_key", "Incorrect API key provided.") }, outcome: "fatal", said: ["invalid_api_key", "Incorrect API key provided."], keyCheck: ["invalid_api_key"] },
  { name: "typed error frame, invalid parameter", behaviour: { kind: "frame", frame: typed("invalid_request_error", "InvalidParameter", "Sample rate should be 16000.") }, outcome: "show", said: ["InvalidParameter", "Sample rate should be 16000."], keyCheck: ["InvalidParameter"] },
  { name: "normal close with a reason", behaviour: { kind: "close", code: 1008, reason: "policy violation" }, outcome: "retry", said: ["1008", "policy violation"], keyCheck: ["连接被关闭"] },
  { name: "dropped mid-stream with no frame", behaviour: { kind: "drop" }, outcome: "retry", keyCheck: ["连接被关闭"] },
]

const qwenOnlyScenarios: FailureScenario[] = [
  { name: "transcription.failed event", behaviour: { kind: "frame", frame: { type: "conversation.item.input_audio_transcription.failed", item_id: "i", error: { code: "audio_decode_failed", message: "Cannot decode the audio." } } }, outcome: "show", said: ["audio_decode_failed", "Cannot decode the audio."] },
]

const httpKeyChecks: HttpKeyCheckShape[] = []

export const dashscopeGreet = (connection: Parameters<ProviderFixture["greet"]>[0]) => send(connection, { event_id: "e0", type: "session.created", session: { id: "sess" } })
export const dashscopeAnswer: ProviderFixture["answer"] = (connection, message) => {
  const { type } = frameOf(message)
  if (type === "session.update") send(connection, { event_id: "e1", type: "session.updated", session: {} })
  if (type === "session.finish") send(connection, { event_id: "e9", type: "session.finished" })
}
export const dashscopeIsAudio: ProviderFixture["isAudio"] = (message) => frameOf(message).type === "input_audio_buffer.append"

export const qwenFixture: ProviderFixture = {
  id: "qwen",
  docs: ["https://www.alibabacloud.com/help/en/model-studio/qwen-asr-realtime-api", "https://www.alibabacloud.com/help/en/model-studio/error-code"],
  greet: dashscopeGreet,
  answer: dashscopeAnswer,
  isAudio: dashscopeIsAudio,
  scenarios: [...dashscopeScenarios, ...qwenOnlyScenarios],
  httpKeyChecks,
}
