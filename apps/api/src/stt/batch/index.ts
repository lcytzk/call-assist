import type { SecretReader } from "../../secrets.ts"
import { PROVIDERS } from "../registry.ts"
import { STT_SAMPLE_RATE, type Language, type ProviderId } from "../types.ts"
import { wavHeader } from "../../wav.ts"
import { transcribeElevenLabs } from "./elevenlabs.ts"
import { transcribeSoniox } from "./soniox.ts"
import type { TranscribeUtterance, UtteranceOptions, UtteranceResult } from "./types.ts"

export { BatchError } from "./types.ts"
export type { UtteranceResult } from "./types.ts"

const CLIENTS: Partial<Record<ProviderId, TranscribeUtterance>> = {
  elevenlabs: transcribeElevenLabs,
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
  language?: Language
}

/** The batch recogniser of the same provider and key as the realtime one; undefined when the key is missing. */
export function utteranceCall(id: ProviderId, secrets: SecretReader, context: UtteranceContext): UtteranceCall | undefined {
  const client = CLIENTS[id]
  const apiKey = secrets.get(PROVIDERS[id].keyName)
  if (!client || !apiKey) return undefined
  const options: UtteranceOptions = {
    apiKey,
    language: context.language ?? "ja",
    topic: context.topic,
    keyterms: context.keyterms,
    translate: context.translate && id === "soniox",
    url: secrets.get(batchUrlName(id)),
  }
  return (wav) => client(wav, options)
}

function batchUrlName(id: ProviderId): string {
  return id === "soniox" ? "SONIOX_API_URL" : "ELEVENLABS_BATCH_URL"
}

export function wavOf(pcm: Int16Array): Buffer {
  return Buffer.concat([wavHeader(pcm.byteLength, STT_SAMPLE_RATE), Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)])
}
