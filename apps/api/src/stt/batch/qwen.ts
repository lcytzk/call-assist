import type { DashscopeRegion } from "../dashscope.ts"
import { parseJson, send } from "./http.ts"
import { BatchError, type TranscribeUtterance, type UtteranceOptions } from "./types.ts"

/**
 * Qwen3-ASR-Flash, non-realtime, through the OpenAI-compatible endpoint (base64 audio in a data URL, one request per utterance).
 * https://www.alibabacloud.com/help/en/model-studio/qwen-asr-api-reference
 * The page now lists workspace domains (`<WorkspaceId>.<region>.maas.aliyuncs.com`) and calls these the old ones;
 * a workspace domain goes in DASHSCOPE_HTTP_URL.
 */
export const QWEN_BATCH_MODEL = "qwen3-asr-flash"
export const DASHSCOPE_HTTP_BASES: Record<DashscopeRegion, string> = {
  intl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  cn: "https://dashscope.aliyuncs.com/compatible-mode/v1",
}
const SERVICE = "阿里 Qwen3-ASR"
const MAX_CONTEXT_CHARS = 4000

function requestBody(wav: Buffer, options: UtteranceOptions, withContext: boolean): string {
  const context = [options.topic, ...(options.keyterms ?? [])].filter(Boolean).join("\n").slice(0, MAX_CONTEXT_CHARS)
  const messages: unknown[] = []
  if (withContext && context) messages.push({ role: "system", content: context })
  messages.push({ role: "user", content: [{ type: "input_audio", input_audio: { data: `data:audio/wav;base64,${wav.toString("base64")}` } }] })
  return JSON.stringify({ model: QWEN_BATCH_MODEL, messages, stream: false, asr_options: { language: options.language, enable_itn: false } })
}

async function transcribeAt(base: string, wav: Buffer, options: UtteranceOptions): Promise<string> {
  const url = `${base.replace(/\/$/, "")}/chat/completions`
  const headers = { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json" }
  const hasContext = Boolean(options.topic || options.keyterms?.length)
  let body: string
  try {
    body = (await send(SERVICE, options, url, { method: "POST", headers, body: requestBody(wav, options, true) })).body
  } catch (error) {
    // the compatible mode's system message for context is not shown in an example; a service that refuses it still gets the audio
    if (!(hasContext && error instanceof BatchError && error.status === 400)) throw error
    body = (await send(SERVICE, options, url, { method: "POST", headers, body: requestBody(wav, options, false) })).body
  }
  const choices = parseJson(SERVICE, body).choices as { message?: { content?: unknown } }[] | undefined
  const content = choices?.[0]?.message?.content
  return typeof content === "string" ? content.trim() : ""
}

export const transcribeQwen: TranscribeUtterance = async (wav, options) => {
  if (options.url) return { text: await transcribeAt(options.url, wav, options) }
  const region = options.region ?? "intl"
  try {
    return { text: await transcribeAt(DASHSCOPE_HTTP_BASES[region], wav, options) }
  } catch (error) {
    // a mainland key is rejected by the international site, which says nothing else about it
    if (options.region || !(error instanceof BatchError) || error.status !== 401) throw error
    const text = await transcribeAt(DASHSCOPE_HTTP_BASES.cn, wav, options)
    options.rememberRegion?.("cn")
    return { text }
  }
}
