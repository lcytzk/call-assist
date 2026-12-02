export type SchemeId = "elevenlabs" | "qwen" | "soniox" | "manual"

export interface Scheme {
  id: SchemeId
  label: string
  summary: string
  tag?: string
  sttProvider: "elevenlabs" | "qwen" | "soniox" | ""
  sttKey?: string
  sttName?: string
}

export const DEEPSEEK_KEY = "DEEPSEEK_API_KEY"

export const SCHEMES: Scheme[] = [
  {
    id: "elevenlabs",
    label: "ElevenLabs 识别 + DeepSeek",
    summary: "识别 ElevenLabs Scribe v2 Realtime；中文与建议回复 DeepSeek",
    tag: "免费起步",
    sttProvider: "elevenlabs",
    sttKey: "ELEVENLABS_API_KEY",
    sttName: "ElevenLabs",
  },
  {
    id: "qwen",
    label: "阿里 Qwen 识别 + DeepSeek",
    summary: "识别 阿里 Qwen3-ASR；中文与建议回复 DeepSeek",
    sttProvider: "qwen",
    sttKey: "DASHSCOPE_API_KEY",
    sttName: "阿里",
  },
  {
    id: "soniox",
    label: "Soniox 识别 + DeepSeek",
    summary: "识别 Soniox（可同时出中文）；建议回复 DeepSeek",
    sttProvider: "soniox",
    sttKey: "SONIOX_API_KEY",
    sttName: "Soniox",
  },
  {
    id: "manual",
    label: "只要建议回复",
    summary: "不识别，对方的话手动输入；建议回复 DeepSeek",
    sttProvider: "",
  },
]

export function schemeById(id: SchemeId): Scheme {
  return SCHEMES.find((scheme) => scheme.id === id) ?? SCHEMES[SCHEMES.length - 1]
}

export function resolveScheme(saved: { scheme?: string; sttProvider?: string }): SchemeId {
  const fromScheme = SCHEMES.find((scheme) => scheme.id === saved.scheme)
  if (fromScheme) return fromScheme.id
  return SCHEMES.find((scheme) => scheme.sttProvider === (saved.sttProvider ?? ""))?.id ?? "manual"
}

export function keysFor(scheme: Scheme, replyIsDeepseek: boolean): string[] {
  return [...(scheme.sttKey ? [scheme.sttKey] : []), ...(replyIsDeepseek ? [DEEPSEEK_KEY] : [])]
}
