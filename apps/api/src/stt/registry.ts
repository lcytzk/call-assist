import { ElevenLabsStream } from "./elevenlabs.ts"
import { QwenStream } from "./qwen.ts"
import { SonioxStream } from "./soniox.ts"
import { DASHSCOPE_REGION_NAME, type SecretReader } from "../secrets.ts"
import type { ProviderId, ProviderSettings, SttEvent, SttProvider, SttStartOptions, SttStream } from "./types.ts"

export const PROVIDERS: Record<ProviderId, SttProvider & { urlName: string; extraNames: string[] }> = {
  elevenlabs: {
    id: "elevenlabs",
    label: "ElevenLabs Scribe v2",
    keyName: "ELEVENLABS_API_KEY",
    urlName: "ELEVENLABS_WS_URL",
    extraNames: ["ELEVENLABS_VAD_SILENCE_SECS"],
    start: (options, emit, settings) => new ElevenLabsStream(options, emit, settings).open(),
  },
  qwen: {
    id: "qwen",
    label: "阿里 Qwen3-ASR",
    keyName: "DASHSCOPE_API_KEY",
    urlName: "DASHSCOPE_WS_URL",
    extraNames: ["QWEN_SILENCE_MS", DASHSCOPE_REGION_NAME],
    start: (options, emit, settings) => new QwenStream(options, emit, settings).open(),
  },
  soniox: {
    id: "soniox",
    label: "Soniox",
    keyName: "SONIOX_API_KEY",
    urlName: "SONIOX_WS_URL",
    extraNames: ["SONIOX_MAX_ENDPOINT_DELAY_MS"],
    start: (options, emit, settings) => new SonioxStream(options, emit, settings).open(),
  },
}

export interface ProviderStatus {
  id: ProviderId
  label: string
  configured: boolean
  keyName: string
}

export function providerStatuses(secrets: SecretReader): ProviderStatus[] {
  return Object.values(PROVIDERS).map((provider) => ({ id: provider.id, label: provider.label, keyName: provider.keyName, configured: Boolean(secrets.get(provider.keyName)) }))
}

export function settingsFor(id: ProviderId, secrets: SecretReader): ProviderSettings | undefined {
  const provider = PROVIDERS[id]
  const apiKey = secrets.get(provider.keyName)
  if (!apiKey) return undefined
  const extra = Object.fromEntries(provider.extraNames.map((name) => [name, secrets.get(name)]))
  const rememberRegion = id === "qwen" ? (region: string) => secrets.remember?.(DASHSCOPE_REGION_NAME, region) : undefined
  return { apiKey, url: secrets.get(provider.urlName), extra, rememberRegion }
}

export function startProvider(id: ProviderId, options: SttStartOptions, emit: (event: SttEvent) => void, secrets: SecretReader): SttStream | undefined {
  const settings = settingsFor(id, secrets)
  return settings ? PROVIDERS[id].start(options, emit, settings) : undefined
}
