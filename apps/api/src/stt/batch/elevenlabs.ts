import { usableKeyterms } from "../keyterm-limits.ts"
import { blobOf, parseJson, send } from "./http.ts"
import { LANGUAGE_CODES } from "../types.ts"
import type { TranscribeUtterance } from "./types.ts"

/** https://elevenlabs.io/docs/api-reference/speech-to-text/convert */
export const ELEVENLABS_BATCH_URL = "https://api.elevenlabs.io/v1/speech-to-text"
export const ELEVENLABS_BATCH_MODEL = "scribe_v2"
const SERVICE = "ElevenLabs"

export const transcribeElevenLabs: TranscribeUtterance = async (wav, options) => {
  const form = new FormData()
  form.set("model_id", ELEVENLABS_BATCH_MODEL)
  form.set("language_code", LANGUAGE_CODES.elevenlabs[options.language])
  form.set("tag_audio_events", "false")
  for (const term of usableKeyterms(options.keyterms).used) form.append("keyterms", term)
  form.set("file", blobOf(wav), "utterance.wav")
  const { body } = await send(SERVICE, options, options.url ?? ELEVENLABS_BATCH_URL, { method: "POST", headers: { "xi-api-key": options.apiKey }, body: form })
  const { text } = parseJson(SERVICE, body)
  return { text: typeof text === "string" ? text.trim() : "" }
}
