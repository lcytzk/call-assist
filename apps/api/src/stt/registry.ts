import { DASHSCOPE_REGIONS, parseDashscopeRegion } from "./dashscope.ts"
import { ELEVENLABS_MODEL, ElevenLabsStream } from "./elevenlabs.ts"
import { QWEN_MODEL, QwenStream } from "./qwen.ts"
import { LIVETRANSLATE_MODEL, QwenLiveTranslateStream } from "./qwen-livetranslate.ts"
import { SONIOX_MODEL, SonioxStream } from "./soniox.ts"
import { DASHSCOPE_REGION_NAME, type SecretReader } from "../secrets.ts"
import type { ProviderId, ProviderSettings, SttEvent, SttProvider, SttStartOptions, SttStream } from "./types.ts"

export const PROVIDERS: Record<ProviderId, SttProvider & { urlName: string; extraNames: string[] }> = {
  "qwen-livetranslate": {
    id: "qwen-livetranslate",
    label: "阿里同传",
    keyName: "DASHSCOPE_API_KEY",
    model: LIVETRANSLATE_MODEL,
    urlName: "DASHSCOPE_WS_URL",
    extraNames: [DASHSCOPE_REGION_NAME],
    start: (options, emit, settings) => new QwenLiveTranslateStream(options, emit, settings).open(),
  },
  elevenlabs: {
    id: "elevenlabs",
    label: "ElevenLabs Scribe v2",
    keyName: "ELEVENLABS_API_KEY",
    model: ELEVENLABS_MODEL,
    urlName: "ELEVENLABS_WS_URL",
    extraNames: ["ELEVENLABS_VAD_SILENCE_SECS"],
    start: (options, emit, settings) => new ElevenLabsStream(options, emit, settings).open(),
  },
  qwen: {
    id: "qwen",
    label: "阿里 Qwen3-ASR",
    keyName: "DASHSCOPE_API_KEY",
    model: QWEN_MODEL,
    urlName: "DASHSCOPE_WS_URL",
    extraNames: ["QWEN_SILENCE_MS", DASHSCOPE_REGION_NAME],
    start: (options, emit, settings) => new QwenStream(options, emit, settings).open(),
  },
  soniox: {
    id: "soniox",
    label: "Soniox",
    keyName: "SONIOX_API_KEY",
    model: SONIOX_MODEL,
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
  model: string
  /** Where the model runs, when the key's region is known. */
  region?: string
}

export function providerStatuses(secrets: SecretReader): ProviderStatus[] {
  const region = parseDashscopeRegion(secrets.get(DASHSCOPE_REGION_NAME))
  return Object.values(PROVIDERS).map((provider) => ({
    id: provider.id,
    label: provider.label,
    keyName: provider.keyName,
    model: provider.model,
    configured: Boolean(secrets.get(provider.keyName)),
    region: provider.keyName === "DASHSCOPE_API_KEY" && region ? DASHSCOPE_REGIONS[region].label : undefined,
  }))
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
