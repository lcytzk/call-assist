export type RecognizerId = "qwen-livetranslate" | "elevenlabs" | "qwen" | "soniox" | "qwen-local"

export interface Recognizer {
  id: RecognizerId
  label: string
  summary: string
  tag?: string
  /** Empty for the one that runs on this machine and needs none. */
  keyName: string
  local?: boolean
  /** Short name for the one-line status. */
  shortName: string
  /** The provider can also return the Chinese itself, switched on in settings. */
  translateOption?: boolean
  /** The provider always returns the Chinese itself. */
  alwaysTranslates?: boolean
  /** The provider has a non-realtime API for the one-utterance-at-a-time microphone mode. */
  utterance: boolean
  /** Which model of a shared key this is, as the key check names it. */
  modelId?: string
}

export function suppliesChinese(recognizer: Recognizer, translateSwitch: boolean): boolean {
  return Boolean(recognizer.alwaysTranslates || (recognizer.translateOption && translateSwitch))
}

export const RECOGNIZERS: Recognizer[] = [
  {
    id: "qwen-livetranslate",
    label: "阿里同传",
    summary: "日语原文 + 中文同传，免费额度内",
    keyName: "DASHSCOPE_API_KEY",
    shortName: "阿里同传",
    alwaysTranslates: true,
    utterance: true,
    modelId: "qwen-livetranslate",
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    summary: "Scribe v2 Realtime",
    tag: "免费起步",
    keyName: "ELEVENLABS_API_KEY",
    shortName: "ElevenLabs",
    utterance: true,
  },
  {
    id: "qwen",
    label: "阿里 Qwen",
    summary: "Qwen3-ASR，国内外都能用",
    keyName: "DASHSCOPE_API_KEY",
    shortName: "阿里 Qwen",
    utterance: true,
    modelId: "qwen",
  },
  {
    id: "soniox",
    label: "Soniox",
    summary: "可同时出中文",
    keyName: "SONIOX_API_KEY",
    shortName: "Soniox",
    utterance: true,
    translateOption: true,
  },
  {
    id: "qwen-local",
    label: "本地 Qwen3-ASR",
    summary: "这台 Mac 上识别，说完一句出结果",
    tag: "本地",
    keyName: "",
    local: true,
    shortName: "本地 Qwen",
    utterance: true,
  },
]

export const UTTERANCE_UNSUPPORTED = "该识别服务不支持逐句"

/** The microphone mode that is actually used: utterance mode needs a provider that has a batch API, and falls back to realtime without one. */
export function effectiveMicMode(wanted: "realtime" | "utterance" | undefined, recognizer: Recognizer): "realtime" | "utterance" {
  if (recognizer.local) return "utterance"
  return wanted === "utterance" && recognizer.utterance ? "utterance" : "realtime"
}

export function recognizerById(id: RecognizerId): Recognizer {
  return RECOGNIZERS.find((recognizer) => recognizer.id === id) ?? RECOGNIZERS[0]
}

function isRecognizerId(value: string | undefined): value is RecognizerId {
  return RECOGNIZERS.some((recognizer) => recognizer.id === value)
}

/** What the page remembers about recognition; `recognizer` is undefined until one is chosen, and `scheme` and `sttProvider` are from before the two were separated. */
export interface SavedRecognition {
  recognizer?: string
  recognize?: boolean
  scheme?: string
  sttProvider?: string
}

export function resolveRecognizer(saved: SavedRecognition): RecognizerId | undefined {
  if (isRecognizerId(saved.recognizer)) return saved.recognizer
  if (isRecognizerId(saved.scheme)) return saved.scheme
  return isRecognizerId(saved.sttProvider) ? saved.sttProvider : undefined
}

/** The old 「只要建议回复」 scheme (or an empty provider from before schemes) is recognition off; a fresh start is on. */
export function resolveRecognize(saved: SavedRecognition): boolean {
  if (saved.recognize !== undefined) return saved.recognize
  return saved.scheme !== "manual" && saved.sttProvider !== ""
}

/** Used when nothing was chosen: the one that already has a key, otherwise the one with a free start. */
export function defaultRecognizer(configured: Record<string, boolean> | undefined): RecognizerId {
  if (configured?.[recognizerById("qwen-livetranslate").keyName]) return "qwen-livetranslate"
  return "elevenlabs"
}
