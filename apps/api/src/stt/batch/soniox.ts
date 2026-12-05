import { blobOf, parseJson, send } from "./http.ts"
import { LANGUAGE_CODES } from "../types.ts"
import { BatchError, type TranscribeUtterance, type UtteranceOptions } from "./types.ts"

/**
 * Soniox async API: upload the file, create a transcription, poll until it completes, read the transcript, delete both.
 * https://docs.soniox.com/stt/async/async-transcription and the API reference under /stt/api-reference.
 */
export const SONIOX_API_URL = "https://api.soniox.com/v1"
export const SONIOX_BATCH_MODEL = "stt-async-v6"
const SERVICE = "Soniox"
const MAX_CONTEXT_CHARS = 9000
const POLL_INTERVAL_MS = 400
const POLL_LIMIT_MS = 60_000

interface Token {
  text: string
  translation_status?: string
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export const transcribeSoniox: TranscribeUtterance = async (wav, options) => {
  const api = options.url ?? SONIOX_API_URL
  const auth = { Authorization: `Bearer ${options.apiKey}` }
  const sleep = options.sleep ?? wait

  const upload = new FormData()
  upload.set("file", blobOf(wav), "utterance.wav")
  const fileId = String(parseJson(SERVICE, (await send(SERVICE, options, `${api}/files`, { method: "POST", headers: auth, body: upload })).body).id)
  try {
    const transcriptionId = await createTranscription(api, auth, fileId, options)
    try {
      await waitUntilDone(api, auth, transcriptionId, options, sleep)
      const { body } = await send(SERVICE, options, `${api}/transcriptions/${transcriptionId}/transcript`, { headers: auth })
      return readTokens(parseJson(SERVICE, body))
    } finally {
      await cleanUp(`${api}/transcriptions/${transcriptionId}`, auth, options)
    }
  } finally {
    await cleanUp(`${api}/files/${fileId}`, auth, options)
  }
}

async function createTranscription(api: string, auth: Record<string, string>, fileId: string, options: UtteranceOptions): Promise<string> {
  const context: Record<string, unknown> = {}
  if (options.topic) context.text = options.topic.slice(0, MAX_CONTEXT_CHARS)
  const terms = (options.keyterms ?? []).filter(Boolean)
  if (terms.length) context.terms = terms
  const config: Record<string, unknown> = { model: SONIOX_BATCH_MODEL, file_id: fileId, language_hints: [LANGUAGE_CODES.soniox[options.language]] }
  if (Object.keys(context).length) config.context = context
  if (options.translate) config.translation = { type: "one_way", target_language: "zh" }
  const { body } = await send(SERVICE, options, `${api}/transcriptions`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(config) })
  return String(parseJson(SERVICE, body).id)
}

async function waitUntilDone(api: string, auth: Record<string, string>, id: string, options: UtteranceOptions, sleep: (ms: number) => Promise<void>): Promise<void> {
  const attempts = Math.ceil(POLL_LIMIT_MS / POLL_INTERVAL_MS)
  for (let attempt = 0; attempt < attempts; attempt++) {
    const status = parseJson(SERVICE, (await send(SERVICE, options, `${api}/transcriptions/${id}`, { headers: auth })).body)
    if (status.status === "completed") return
    if (status.status === "error") throw new BatchError(`${SERVICE} 识别失败：${String(status.error_message ?? status.error_type ?? "未知错误")}`, false)
    await sleep(POLL_INTERVAL_MS)
  }
  throw new BatchError(`${SERVICE} 识别超时`, false)
}

function readTokens(transcript: Record<string, unknown>): { text: string; translation?: string } {
  const tokens = (transcript.tokens as Token[] | undefined) ?? []
  const spoken = tokens.filter((token) => token.translation_status !== "translation").map((token) => token.text)
  const translated = tokens.filter((token) => token.translation_status === "translation").map((token) => token.text)
  const text = (tokens.length ? spoken.join("") : String(transcript.text ?? "")).replace(/<(?:end|fin)>/g, "").trim()
  const translation = translated.join("").trim()
  return translation ? { text, translation } : { text }
}

/** The result is already in hand; a failed delete only leaves a file that Soniox removes by itself after 30 days. */
async function cleanUp(url: string, auth: Record<string, string>, options: UtteranceOptions): Promise<void> {
  try {
    await send(SERVICE, options, url, { method: "DELETE", headers: auth })
  } catch {
    // see above
  }
}
