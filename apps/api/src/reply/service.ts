import { Hono } from "hono"
import type { SecretReader } from "../secrets.ts"
import { finalizeByMode, ReplyError, type ReplyResult } from "./answer.ts"
import { callDeepSeek, DEFAULT_DEEPSEEK_MODEL, DEFAULT_REPLY_THINKING, parseThinking, TIDY_MAX_TOKENS, TIDY_TIMEOUT_MS } from "./deepseek.ts"
import { buildReplyRequest, type ReplyInput, type ReplyMode } from "./prompt.ts"
import { buildSpeakRequest, finalizeSpeak, validSpeakInput } from "./speak.ts"
import { buildTidyRequest, checkDifficulty, checkTidyInput, finalizeTidy } from "./tidy.ts"

export interface ReplyServiceOptions {
  secrets: SecretReader
  fetchImpl?: typeof fetch
  log?: (line: string) => void
}

function failure(error: unknown): { ok: false; error: { code: string; message: string } } {
  if (error instanceof ReplyError) return { ok: false, error: { code: error.code, message: error.message } }
  return { ok: false, error: { code: "failed", message: `出错了：${error instanceof Error ? error.message : String(error)}` } }
}

function modeOf(value: unknown): ReplyMode {
  return value === "translate" ? "translate" : "reply"
}

function validInput(value: unknown): value is ReplyInput {
  const input = value as ReplyInput | undefined
  return Boolean(input && typeof input === "object" && Array.isArray(input.turns) && input.target && typeof input.target.text === "string" && input.target.text.trim())
}

/**
 * The model calls for replies. DeepSeek is called from here so the key stays on this machine;
 * for the OS's Claude the page makes the call and sends the answer to /finalize, which does the
 * same checking and reading.
 */
export function replyRoutes({ secrets, fetchImpl, log }: ReplyServiceOptions): Hono {
  const routes = new Hono()

  routes.get("/status", (c) => c.json({ deepseek: { configured: Boolean(secrets.get("DEEPSEEK_API_KEY")), model: secrets.get("DEEPSEEK_MODEL") || DEFAULT_DEEPSEEK_MODEL } }))

  routes.post("/", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { input?: unknown; model?: unknown; mode?: unknown; thinking?: unknown } | null
    if (!validInput(body?.input)) return c.json({ ok: false, error: { code: "bad_request", message: "请求里缺少对话内容" } }, 400)
    const apiKey = secrets.get("DEEPSEEK_API_KEY")
    if (!apiKey) return c.json({ ok: false, error: { code: "not_configured", message: "DeepSeek 未配置：在 .env.local 里填 DEEPSEEK_API_KEY" } }, 503)
    const model = typeof body?.model === "string" && body.model.trim() ? body.model.trim() : secrets.get("DEEPSEEK_MODEL")
    const mode = modeOf(body?.mode)
    const thinking = mode === "reply" ? (parseThinking(body?.thinking) ?? parseThinking(secrets.get("DEEPSEEK_THINKING")) ?? DEFAULT_REPLY_THINKING) : undefined
    try {
      const answer = await callDeepSeek(buildReplyRequest(body!.input as ReplyInput, mode), { apiKey, model, thinking, url: secrets.get("DEEPSEEK_URL"), fetchImpl, log, kind: mode === "translate" ? "translate" : "reply" })
      const result: ReplyResult = finalizeByMode(answer.text, { model: answer.model, durationMs: answer.durationMs }, mode)
      return c.json({ ok: true, result })
    } catch (error) {
      return c.json(failure(error), 502)
    }
  })

  routes.post("/prompt", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { input?: unknown; mode?: unknown } | null
    if (!validInput(body?.input)) return c.json({ ok: false, error: { code: "bad_request", message: "请求里缺少对话内容" } }, 400)
    return c.json({ ok: true, request: buildReplyRequest(body!.input as ReplyInput, modeOf(body?.mode)) })
  })

  routes.post("/finalize", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { raw?: unknown; meta?: { model?: string; effort?: string; durationMs?: number }; mode?: unknown } | null
    try {
      return c.json({ ok: true, result: finalizeByMode(body?.raw, body?.meta ?? {}, modeOf(body?.mode)) })
    } catch (error) {
      return c.json(failure(error), 502)
    }
  })

  routes.post("/speak", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { input?: unknown; model?: unknown } | null
    if (!validSpeakInput(body?.input)) return c.json({ ok: false, error: { code: "bad_request", message: "没有要翻译的话" } }, 400)
    const apiKey = secrets.get("DEEPSEEK_API_KEY")
    if (!apiKey) return c.json({ ok: false, error: { code: "not_configured", message: "DeepSeek 未配置：在 .env.local 里填 DEEPSEEK_API_KEY" } }, 503)
    const model = typeof body?.model === "string" && body.model.trim() ? body.model.trim() : secrets.get("DEEPSEEK_MODEL")
    try {
      const answer = await callDeepSeek(buildSpeakRequest(body!.input), { apiKey, model, thinking: "off", url: secrets.get("DEEPSEEK_URL"), fetchImpl, log, kind: "translate" })
      return c.json({ ok: true, result: finalizeSpeak(answer.text, { model: answer.model, durationMs: answer.durationMs }, body!.input.backTranslate !== false) })
    } catch (error) {
      return c.json(failure(error), 502)
    }
  })

  routes.post("/speak/prompt", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { input?: unknown } | null
    if (!validSpeakInput(body?.input)) return c.json({ ok: false, error: { code: "bad_request", message: "没有要翻译的话" } }, 400)
    return c.json({ ok: true, request: buildSpeakRequest(body!.input) })
  })

  routes.post("/speak/finalize", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { raw?: unknown; meta?: { model?: string; durationMs?: number }; backTranslate?: boolean } | null
    try {
      return c.json({ ok: true, result: finalizeSpeak(body?.raw, body?.meta ?? {}, body?.backTranslate !== false) })
    } catch (error) {
      return c.json(failure(error), 502)
    }
  })

  routes.post("/tidy", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { topic?: unknown; model?: unknown; difficulty?: unknown } | null
    try {
      const topic = checkTidyInput(body?.topic)
      const apiKey = secrets.get("DEEPSEEK_API_KEY")
      if (!apiKey) return c.json({ ok: false, error: { code: "not_configured", message: "DeepSeek 未配置：在 .env.local 里填 DEEPSEEK_API_KEY" } }, 503)
      const model = typeof body?.model === "string" && body.model.trim() ? body.model.trim() : secrets.get("DEEPSEEK_MODEL")
      const answer = await callDeepSeek(buildTidyRequest(topic, checkDifficulty(body?.difficulty)), { apiKey, model, url: secrets.get("DEEPSEEK_URL"), fetchImpl, log, kind: "tidy", maxTokens: TIDY_MAX_TOKENS, timeoutMs: TIDY_TIMEOUT_MS })
      return c.json({ ok: true, ...finalizeTidy(answer.text), model: answer.model, durationMs: answer.durationMs })
    } catch (error) {
      return c.json(failure(error), error instanceof ReplyError && error.code === "bad_request" ? 400 : 502)
    }
  })

  routes.post("/tidy/prompt", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { topic?: unknown; difficulty?: unknown } | null
    try {
      return c.json({ ok: true, request: buildTidyRequest(checkTidyInput(body?.topic), checkDifficulty(body?.difficulty)) })
    } catch (error) {
      return c.json(failure(error), 400)
    }
  })

  routes.post("/tidy/finalize", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { raw?: unknown } | null
    try {
      return c.json({ ok: true, ...finalizeTidy(body?.raw) })
    } catch (error) {
      return c.json(failure(error), 502)
    }
  })

  return routes
}
