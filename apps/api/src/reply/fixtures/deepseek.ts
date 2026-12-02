/**
 * DeepSeek HTTP errors: https://api-docs.deepseek.com/quick_start/error_codes lists 400, 401 Authentication Fails,
 * 402 Insufficient Balance, 408, 413, 422, 429 Rate Limit Reached, 500 Server Error, 503 Server Overloaded, 504.
 * The body is OpenAI-style `{error:{message,type,param,code}}`; gateways in front of it may answer with HTML.
 */
const error = (message: string, type: string) => ({ error: { message, type, param: null, code: "invalid_request_error" } })

export interface DeepSeekFailureShape {
  name: string
  status: number
  body: unknown
  /** What the page gets: the code it can act on, and words the message must carry. */
  reply: { code: string; contains: string[] }
  /** The balance endpoint (key check) answering the same way. */
  keyCheck: { contains: string[] }
}

export const DEEPSEEK_FAILURES: DeepSeekFailureShape[] = [
  { name: "401 Authentication Fails", status: 401, body: error("Authentication Fails (governor)", "authentication_error"), reply: { code: "unauthorized", contains: ["401", "API key 不对", "Authentication Fails"] }, keyCheck: { contains: ["key 无效"] } },
  { name: "402 Insufficient Balance", status: 402, body: error("Insufficient Balance", "unknown_error"), reply: { code: "insufficient_balance", contains: ["402", "余额不足", "Insufficient Balance"] }, keyCheck: { contains: ["余额不足", "Insufficient Balance"] } },
  { name: "422 Invalid Parameters", status: 422, body: error("Invalid parameter: max_tokens", "invalid_request_error"), reply: { code: "failed", contains: ["422", "Invalid parameter: max_tokens"] }, keyCheck: { contains: ["422", "Invalid parameter: max_tokens"] } },
  { name: "429 Rate Limit Reached", status: 429, body: error("Rate limit reached for requests", "rate_limit_reached"), reply: { code: "busy", contains: ["429", "限流", "Rate limit reached"] }, keyCheck: { contains: ["429", "Rate limit reached"] } },
  { name: "500 Server Error", status: 500, body: error("The server had an error while processing your request", "server_error"), reply: { code: "failed", contains: ["500", "服务器出错", "The server had an error"] }, keyCheck: { contains: ["500", "The server had an error"] } },
  { name: "503 Server Overloaded", status: 503, body: error("The server is overloaded", "server_overloaded"), reply: { code: "failed", contains: ["503", "繁忙", "The server is overloaded"] }, keyCheck: { contains: ["503", "The server is overloaded"] } },
  { name: "502 from a gateway with an HTML page", status: 502, body: "<html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>", reply: { code: "failed", contains: ["502", "网关出错", "网页"] }, keyCheck: { contains: ["502"] } },
]

export const DEEPSEEK_BAD_COMPLETIONS: { name: string; body: unknown; contains: string[] }[] = [
  { name: "200 whose body is not JSON", body: "upstream connect error or disconnect/reset before headers", contains: ["不是 JSON", "upstream connect error"] },
  { name: "empty content (JSON mode answers blanks)", body: { choices: [{ message: { content: "  " }, finish_reason: "stop" }] }, contains: ["空内容"] },
  { name: "answer cut off by max_tokens", body: { choices: [{ message: { content: '{"reply_ja":"は' }, finish_reason: "length" }] }, contains: ["截断"] },
  { name: "content that is prose, not the JSON object", body: { choices: [{ message: { content: "抱歉，我无法回答这个问题。" }, finish_reason: "stop" }] }, contains: ["不是 JSON", "抱歉"] },
  { name: "content with broken JSON", body: { choices: [{ message: { content: '{"reply_ja": "はい。", "reply_zh": ' }, finish_reason: "stop" }] }, contains: ["JSON"] },
  { name: "no choices at all", body: { choices: [] }, contains: ["空内容"] },
]
