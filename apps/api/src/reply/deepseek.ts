import { ReplyError } from "./answer.ts"
import type { ReplyRequest } from "./prompt.ts"
import type { TidyRequest } from "./tidy.ts"

/**
 * DeepSeek, OpenAI-compatible chat completions: https://api-docs.deepseek.com/ (base URL, bearer key,
 * model ids), /guides/json_mode (`response_format`, the word "json" in the prompt, `max_tokens`),
 * /guides/thinking_mode (thinking is on by default, `thinking: {type: "disabled"}` turns it off, `reasoning_effort` low/high/max sets the effort),
 * /quick_start/error_codes.
 */
export const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions"
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-flash"
const MAX_TOKENS = 500
const THINKING_MAX_TOKENS = 4000
export const TIDY_MAX_TOKENS = 3000
const TIMEOUT_MS = 20_000

/** `off` disables thinking; the others enable it with that `reasoning_effort`. */
export type DeepSeekThinking = "off" | "low" | "high" | "max"
export const DEEPSEEK_THINKING_LEVELS: readonly DeepSeekThinking[] = ["off", "low", "high", "max"]
export const DEFAULT_DEEPSEEK_THINKING: DeepSeekThinking = "off"

/** Suggested replies need to ask the next agenda item, not just acknowledge; measured with scripts/dialogue-sim.ts, off misses that in most runs. */
export const DEFAULT_REPLY_THINKING: DeepSeekThinking = "high"

export function parseThinking(value: unknown): DeepSeekThinking | undefined {
  return DEEPSEEK_THINKING_LEVELS.find((level) => level === value)
}

function thinkingParams(thinking: DeepSeekThinking): Record<string, unknown> {
  return thinking === "off" ? { thinking: { type: "disabled" } } : { thinking: { type: "enabled" }, reasoning_effort: thinking }
}

export interface DeepSeekSettings {
  apiKey: string
  model?: string
  thinking?: DeepSeekThinking
  url?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
  maxTokens?: number
}

const ERROR_HINTS: Record<number, string> = {
  401: "API key 不对",
  402: "余额不足",
  429: "请求太快，被限流",
  500: "服务器出错",
  502: "网关出错",
  503: "服务器繁忙",
  504: "网关超时",
}

const ERROR_CODES: Record<number, string> = { 401: "unauthorized", 402: "insufficient_balance", 429: "busy" }

export async function callDeepSeek(request: ReplyRequest | TidyRequest, settings: DeepSeekSettings): Promise<{ text: string; model: string; durationMs: number }> {
  const model = settings.model || DEFAULT_DEEPSEEK_MODEL
  const thinking = settings.thinking ?? DEFAULT_DEEPSEEK_THINKING
  const fetchImpl = settings.fetchImpl ?? fetch
  const started = Date.now()
  let response: Response
  try {
    response = await fetchImpl(settings.url ?? DEEPSEEK_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${settings.apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: request.system },
          { role: "user", content: request.prompt },
        ],
        ...thinkingParams(thinking),
        response_format: { type: "json_object" },
        max_tokens: settings.maxTokens ?? (thinking === "off" ? MAX_TOKENS : THINKING_MAX_TOKENS),
        temperature: 0.3,
        stream: false,
      }),
      signal: AbortSignal.timeout(settings.timeoutMs ?? TIMEOUT_MS),
    })
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
    throw new ReplyError(timedOut ? "timeout" : "failed", timedOut ? "DeepSeek 超时没有回答" : `连不上 DeepSeek：${error instanceof Error ? error.message : String(error)}`)
  }

  const body = await response.text()
  if (!response.ok) {
    let detail = body.trimStart().startsWith("<") ? "服务器返回的是网页，不是错误说明" : body.slice(0, 300)
    try {
      detail = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? detail
    } catch {
      /* not JSON, keep the start of the body */
    }
    const hint = ERROR_HINTS[response.status]
    throw new ReplyError(ERROR_CODES[response.status] ?? "failed", `DeepSeek ${response.status}${hint ? `（${hint}）` : ""}：${detail}`)
  }

  let content: string | undefined
  try {
    const parsed = JSON.parse(body) as { choices?: { message?: { content?: string }; finish_reason?: string }[] }
    content = parsed.choices?.[0]?.message?.content
    if (parsed.choices?.[0]?.finish_reason === "length") throw new ReplyError("bad_output", "DeepSeek 的回答被截断了")
  } catch (error) {
    if (error instanceof ReplyError) throw error
    throw new ReplyError("bad_output", `DeepSeek 返回的不是 JSON：${body.slice(0, 120)}`)
  }
  if (!content?.trim()) throw new ReplyError("bad_output", "DeepSeek 返回了空内容（输出不是合法 JSON 时 API 会返回空白）")
  return { text: content, model, durationMs: Date.now() - started }
}
