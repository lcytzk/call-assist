import type { SecretReader } from "../secrets.ts"
import { wavHeader } from "../wav.ts"
import type { Language } from "../stt/types.ts"
import type { ServerMessage } from "../types.ts"
import { UtteranceSession, type UtteranceTuning } from "../utterance-session.ts"
import { type LocalAsrEngine, type LocalAsrStatus, LOCAL_PROVIDER, type Priority } from "./engine.ts"

/**
 * Half a second of silence ends a sentence; long speech is cut at a quiet point because latency grows with length.
 * A pause is judged against the loudness of the speech: after gain, room noise sits well above the quietest frame.
 */
export const LOCAL_TUNING: UtteranceTuning = { detector: { rangeDb: 25, loudDb: -26 }, pauseMs: 500, preRollMs: 300, maxMs: 18_000, longCut: "quiet", concurrency: 1, minSpeechMs: 200 }
const WAV_HEADER_BYTES = wavHeader(0, 16000).length

export interface LocalChannel {
  speaker: "other" | "me"
  language?: Language
  sampleRate: 48000 | 16000
  topic?: string
  keyterms: string[]
}

export function localUtteranceSession(engine: LocalAsrEngine, channel: LocalChannel, deps: { secrets: SecretReader; send(message: ServerMessage): void }): UtteranceSession {
  const priority: Priority = channel.speaker
  return new UtteranceSession({ provider: LOCAL_PROVIDER, translate: false, ...channel }, deps, {
    ...LOCAL_TUNING,
    call: async (wav) => {
      const pcm = new Int16Array(new Uint8Array(wav.subarray(WAV_HEADER_BYTES)).buffer)
      return { text: await engine.transcribe(pcm, priority, channel.language) }
    },
  })
}

/** The engine's state as the channel's recognition status; returns the unsubscribe. */
export function reportEngine(engine: LocalAsrEngine, speakers: ("other" | "me")[], send: (message: ServerMessage) => void): () => void {
  const report = ({ state, message }: LocalAsrStatus) => {
    if (state === "off") return
    for (const speaker of speakers) {
      const tag = speaker === "me" ? { speaker } : {}
      send({ type: "stt_status", ...tag, provider: LOCAL_PROVIDER, state: state === "starting" ? "connecting" : state === "ready" ? "live" : "error", message })
      if (state === "error" && message) send({ type: "stt_error", ...tag, message, fatal: false })
    }
  }
  report(engine.status)
  return engine.subscribe(report)
}
