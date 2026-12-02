import { DASHSCOPE_REGION_NAME, type SecretReader } from "../../secrets.ts"
import { parseDashscopeRegion } from "../dashscope.ts"
import { PROVIDERS } from "../registry.ts"
import { STT_SAMPLE_RATE, type ProviderId } from "../types.ts"
import { wavHeader } from "../../wav.ts"
import { transcribeElevenLabs } from "./elevenlabs.ts"
import { transcribeQwen } from "./qwen.ts"
import { transcribeSoniox } from "./soniox.ts"
import type { TranscribeUtterance, UtteranceOptions, UtteranceResult } from "./types.ts"

export { BatchError } from "./types.ts"
export type { UtteranceResult } from "./types.ts"

/** Both Alibaba providers share the key and the batch model; the realtime translation has no batch counterpart. */
const CLIENTS: Partial<Record<ProviderId, TranscribeUtterance>> = {
  elevenlabs: transcribeElevenLabs,
  qwen: transcribeQwen,
  "qwen-livetranslate": transcribeQwen,
  soniox: transcribeSoniox,
}

export function supportsUtterance(id: ProviderId): boolean {
  return id in CLIENTS
}

export type UtteranceCall = (wav: Buffer) => Promise<UtteranceResult>

export interface UtteranceContext {
  topic?: string
  keyterms: string[]
  translate: boolean
}

/** The batch recogniser of the same provider and key as the realtime one; undefined when the key is missing. */
export function utteranceCall(id: ProviderId, secrets: SecretReader, context: UtteranceContext): UtteranceCall | undefined {
  const client = CLIENTS[id]
  const apiKey = secrets.get(PROVIDERS[id].keyName)
  if (!client || !apiKey) return undefined
  const options: UtteranceOptions = {
    apiKey,
    language: "ja",
    topic: context.topic,
    keyterms: context.keyterms,
    translate: context.translate && id === "soniox",
    url: secrets.get(batchUrlName(id)),
    rememberRegion: (region) => secrets.remember?.(DASHSCOPE_REGION_NAME, region),
  }
  return (wav) => client(wav, { ...options, region: parseDashscopeRegion(secrets.get(DASHSCOPE_REGION_NAME)) })
}

function batchUrlName(id: ProviderId): string {
  return id === "soniox" ? "SONIOX_API_URL" : id === "elevenlabs" ? "ELEVENLABS_BATCH_URL" : "DASHSCOPE_HTTP_URL"
}

export function wavOf(pcm: Int16Array): Buffer {
  return Buffer.concat([wavHeader(pcm.byteLength, STT_SAMPLE_RATE), Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)])
}
