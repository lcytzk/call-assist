import type { Difficulty, ReplyInput, ReplyMode, ReplyResult, SpeakInput, SpeakTranslation, TidyResult } from "@api/reply/types"
import { ask, LlmError } from "./llm"

export type ReplyProvider = "deepseek" | "claude-os"

export interface ReplySettings {
  provider: ReplyProvider
  /** DeepSeek's model id; empty uses the backend's default. */
  deepseekModel: string
  /** DeepSeek thinking level for suggested replies (off/low/high/max); empty uses the backend default. */
  deepseekThinking: string
}

export interface ReplyOutcome {
  result: ReplyResult
  /** Wall time of the whole call as the page saw it. */
  roundTripMs: number
}

/** What the page shows when a reply cannot be had; `blocked` ones are shown once, not on every line. */
export class ReplyFailure extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }

  get blocked(): boolean {
    return (
      this.code === "disabled" || this.code === "not_configured" || this.code === "unauthorized" || this.code === "insufficient_balance" || this.code === "cli_missing" || this.code === "not_logged_in"
    )
  }
}

export const OS_MODEL_OFF = "大模型未开启（OS 设置）"

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ReplyFailure("failed", `连不上后端：${error instanceof Error ? error.message : String(error)}`)
  }
  const json = (await response.json().catch(() => null)) as ({ ok: true } & T) | { ok: false; error: { code: string; message: string } } | null
  if (!json) throw new ReplyFailure("failed", `后端返回了无法解析的内容（HTTP ${response.status}）`)
  if (!json.ok) throw new ReplyFailure(json.error.code, json.error.message)
  return json as T
}

/** The user's rough topic as tidy bullet points, plus words and phrases to preview at the given difficulty; one model call, nothing is changed until the user accepts. */
export async function requestTidy(settings: ReplySettings, topic: string, difficulty: Difficulty | undefined, signal?: AbortSignal): Promise<TidyResult> {
  try {
    if (settings.provider === "deepseek") {
      const { tidy, prep, opening } = await postJson<TidyResult>("/api/reply/tidy", { topic, difficulty, model: settings.deepseekModel || undefined }, signal)
      return { tidy, prep, opening }
    }
    const { request } = await postJson<{ request: { system: string; prompt: string; schema: Record<string, unknown> } }>("/api/reply/tidy/prompt", { topic, difficulty }, signal)
    const answer = await ask(request.prompt, { system: request.system, schema: request.schema, timeoutSeconds: 60 }, signal)
    const { tidy, prep, opening } = await postJson<TidyResult>("/api/reply/tidy/finalize", { raw: answer.json ?? answer.text }, signal)
    return { tidy, prep, opening }
  } catch (error) {
    if (signal?.aborted) throw error
    throw fromLlmError(error)
  }
}

function fromLlmError(error: unknown): ReplyFailure {
  if (error instanceof ReplyFailure) return error
  if (error instanceof LlmError) return new ReplyFailure(error.code, error.code === ("disabled" as string) ? OS_MODEL_OFF : error.message)
  return new ReplyFailure("failed", error instanceof Error ? error.message : String(error))
}

export async function requestReply(settings: ReplySettings, input: ReplyInput, mode: ReplyMode = "reply"): Promise<ReplyOutcome> {
  const started = performance.now()
  try {
    if (settings.provider === "deepseek") {
      const { result } = await postJson<{ result: ReplyResult }>("/api/reply", {
        input,
        mode,
        model: settings.deepseekModel || undefined,
        thinking: settings.deepseekThinking || undefined,
      })
      return { result, roundTripMs: Math.round(performance.now() - started) }
    }
    const { request } = await postJson<{
      request: {
        system: string
        prompt: string
        schema: Record<string, unknown>
      }
    }>("/api/reply/prompt", { input, mode })
    const answer = await ask(request.prompt, {
      system: request.system,
      schema: request.schema,
      timeoutSeconds: 30,
    })
    const { result } = await postJson<{ result: ReplyResult }>("/api/reply/finalize", {
      mode,
      raw: answer.json ?? answer.text,
      meta: {
        model: answer.model,
        effort: answer.effort,
        durationMs: answer.durationMs,
      },
    })
    return { result, roundTripMs: Math.round(performance.now() - started) }
  } catch (error) {
    throw fromLlmError(error)
  }
}

/** The local translator's Japanese checked and read by the backend, as the cloud models' answers are. */
export async function finalizeLocalSpeak(raw: { ja: string; back_zh: string }, backTranslate: boolean): Promise<SpeakTranslation> {
  try {
    const { result } = await postJson<{ result: SpeakTranslation }>("/api/reply/speak/finalize", { raw, meta: { model: "PLaMo" }, backTranslate })
    return result
  } catch (error) {
    throw fromLlmError(error)
  }
}

/** The user's Chinese said in Japanese: one model call, by whichever model replies are chosen to use. */
export async function requestSpeakTranslation(settings: ReplySettings, input: SpeakInput): Promise<{ result: SpeakTranslation; roundTripMs: number }> {
  const started = performance.now()
  const roundTripMs = () => Math.round(performance.now() - started)
  try {
    if (settings.provider === "deepseek") {
      const { result } = await postJson<{ result: SpeakTranslation }>("/api/reply/speak", { input, model: settings.deepseekModel || undefined })
      return { result, roundTripMs: roundTripMs() }
    }
    const { request } = await postJson<{ request: { system: string; prompt: string; schema: Record<string, unknown> } }>("/api/reply/speak/prompt", { input })
    const answer = await ask(request.prompt, { system: request.system, schema: request.schema, timeoutSeconds: 30 })
    const { result } = await postJson<{ result: SpeakTranslation }>("/api/reply/speak/finalize", {
      raw: answer.json ?? answer.text,
      meta: { model: answer.model, durationMs: answer.durationMs },
      backTranslate: input.backTranslate,
    })
    return { result, roundTripMs: roundTripMs() }
  } catch (error) {
    throw fromLlmError(error)
  }
}
