import { readingOf } from "../stt-session.ts"
import type { ReplyBody } from "../types.ts"
import type { ReplyMode, ReplyResult } from "./types.ts"
import { LONG_REPLY_KANA_CHARS, MAX_REPLY_JA_CHARS } from "./prompt.ts"

export interface ModelAnswer {
  their_zh: string
  intent_zh: string
  reply_ja: string
  reply_zh: string
  note_zh?: string
  heard_ja?: string
  heard_zh?: string
}

export class ReplyError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export interface CallMeta {
  model?: string
  effort?: string
  durationMs?: number
}

export type { ReplyResult } from "./types.ts"

/** The page spaces the words itself; spaces a model puts between Japanese characters would only confuse the reader. */
export function stripWordSpaces(text: string): string {
  return text.replace(/(?<=[^\x00-\x7f])\s+(?=[^\x00-\x7f])/g, "")
}

const JSON_IN_TEXT = /\{[\s\S]*\}/

/** The model's JSON, from an already-parsed value or from text that may carry words around the object. */
/** A long answer sometimes ends without its last closing braces; adding them back is safe when nothing else is wrong. */
function closeOpenBrackets(text: string): string {
  const open: string[] = []
  let inString = false
  let escaped = false
  for (const char of text) {
    if (inString) {
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === '"') inString = false
    } else if (char === '"') inString = true
    else if (char === "{") open.push("}")
    else if (char === "[") open.push("]")
    else if (char === "}" || char === "]") open.pop()
  }
  return inString ? text : text + open.reverse().join("")
}

export function extractJson(raw: unknown): unknown {
  if (raw && typeof raw === "object") return raw
  if (typeof raw !== "string" || !raw.trim()) throw new ReplyError("bad_output", "模型没有返回内容")
  try {
    return JSON.parse(raw)
  } catch {
    const start = raw.indexOf("{")
    if (start < 0) throw new ReplyError("bad_output", `模型返回的不是 JSON：${raw.slice(0, 120)}`)
    for (const candidate of [JSON_IN_TEXT.exec(raw)?.[0], closeOpenBrackets(raw.slice(start).trimEnd())]) {
      try {
        if (candidate) return JSON.parse(candidate)
      } catch {
        /* try the next shape */
      }
    }
    throw new ReplyError("bad_output", `模型返回的 JSON 无法解析：${raw.slice(0, 120)}`)
  }
}

function text(value: unknown, field: string, required: boolean): string {
  if (value === undefined || value === null) {
    if (required) throw new ReplyError("bad_output", `模型的 JSON 缺少 ${field}`)
    return ""
  }
  if (typeof value !== "string") throw new ReplyError("bad_output", `模型的 JSON 里 ${field} 不是文字`)
  return value.trim()
}

export function validateAnswer(value: unknown): ModelAnswer {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReplyError("bad_output", "模型返回的 JSON 不是对象")
  const object = value as Record<string, unknown>
  const answer: ModelAnswer = {
    their_zh: text(object.their_zh, "their_zh", false),
    intent_zh: text(object.intent_zh, "intent_zh", false),
    reply_ja: stripWordSpaces(text(object.reply_ja, "reply_ja", true)),
    reply_zh: text(object.reply_zh, "reply_zh", true),
    note_zh: text(object.note_zh, "note_zh", false) || undefined,
    heard_ja: stripWordSpaces(text(object.heard_ja, "heard_ja", false)) || undefined,
    heard_zh: text(object.heard_zh, "heard_zh", false) || undefined,
  }
  if (!answer.reply_ja) throw new ReplyError("bad_output", "模型的 JSON 里 reply_ja 是空的")
  return answer
}

function validateTranslation(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReplyError("bad_output", "模型返回的 JSON 不是对象")
  const theirZh = text((value as Record<string, unknown>).their_zh, "their_zh", true)
  if (!theirZh) throw new ReplyError("bad_output", "模型的 JSON 里 their_zh 是空的")
  return theirZh
}

/** The reply as the page shows it: the kana comes from our own reader, whatever the model wrote. */
export function finalizeAnswer(raw: unknown, meta: CallMeta = {}): ReplyResult & { reply: ReplyBody } {
  const answer = validateAnswer(extractJson(raw))
  const reading = readingOf(answer.reply_ja) ?? { chunks: [], kana: answer.reply_ja }
  const kanaLength = [...reading.kana.replace(/\s/g, "")].length
  return {
    their_zh: answer.their_zh,
    heard: answer.heard_ja ? { ja: answer.heard_ja, zh: answer.heard_zh ?? "" } : undefined,
    reply: {
      ja: answer.reply_ja,
      zh: answer.reply_zh,
      note: answer.note_zh,
      intent: answer.intent_zh || undefined,
      reading,
      long: kanaLength > LONG_REPLY_KANA_CHARS || [...answer.reply_ja].length > MAX_REPLY_JA_CHARS * 2 ? true : undefined,
      model: meta.model,
      effort: meta.effort,
      durationMs: meta.durationMs,
    },
  }
}

export function finalizeTranslation(raw: unknown): ReplyResult {
  return { their_zh: validateTranslation(extractJson(raw)) }
}

export function finalizeByMode(raw: unknown, meta: CallMeta, mode: ReplyMode): ReplyResult {
  return mode === "translate" ? finalizeTranslation(raw) : finalizeAnswer(raw, meta)
}
