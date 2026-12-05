export type RecognizerId = "elevenlabs" | "soniox" | "qwen-local"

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
  /** The provider has a non-realtime API for the one-utterance-at-a-time microphone mode. */
  utterance: boolean
  /** The microphone channel can recognise Chinese (for 代我说日语). */
  chinese: boolean
}

export function suppliesChinese(recognizer: Recognizer, translateSwitch: boolean): boolean {
  return Boolean(recognizer.translateOption && translateSwitch)
}

export const RECOGNIZERS: Recognizer[] = [
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    summary: "Scribe v2 Realtime",
    tag: "免费起步",
    keyName: "ELEVENLABS_API_KEY",
    shortName: "ElevenLabs",
    utterance: true,
    chinese: true,
  },
  {
    id: "soniox",
    label: "Soniox",
    summary: "可同时出中文",
    keyName: "SONIOX_API_KEY",
    shortName: "Soniox",
    utterance: true,
    chinese: true,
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
    chinese: true,
  },
]

export const CHINESE_UNSUPPORTED = "该识别服务不支持中文"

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

/** The two Alibaba cloud recognizers were removed; whoever had chosen one gets the one on this machine. */
const REMOVED_RECOGNIZERS = ["qwen", "qwen-livetranslate"]

/** What the page remembers about recognition; `recognizer` is undefined until one is chosen, and `scheme` and `sttProvider` are from before the two were separated. */
export interface SavedRecognition {
  recognizer?: string
  recognize?: boolean
  scheme?: string
  sttProvider?: string
}

export function resolveRecognizer(saved: SavedRecognition): RecognizerId | undefined {
  for (const value of [saved.recognizer, saved.scheme, saved.sttProvider]) {
    if (isRecognizerId(value)) return value
    if (value !== undefined && REMOVED_RECOGNIZERS.includes(value)) return "qwen-local"
  }
  return undefined
}

/** The old 「只要建议回复」 scheme (or an empty provider from before schemes) is recognition off; a fresh start is on. */
export function resolveRecognize(saved: SavedRecognition): boolean {
  if (saved.recognize !== undefined) return saved.recognize
  return saved.scheme !== "manual" && saved.sttProvider !== ""
}

/** Used when nothing was chosen: the one with a free start. */
export const DEFAULT_RECOGNIZER: RecognizerId = "elevenlabs"

/** The choice the user makes: Soniox with its Chinese switched on is a different kind of recognizer from Soniox without it. */
export interface RecognizerChoice {
  recognizer: RecognizerId
  translate: boolean
}

export type ChoiceKey = "elevenlabs" | "soniox" | "soniox+zh" | "qwen-local"

export interface ChoiceGroup {
  label: string
  options: { key: ChoiceKey; label: string }[]
}

export const CHOICE_GROUPS: ChoiceGroup[] = [
  { label: "同传（识别同时出中文）", options: [{ key: "soniox+zh", label: "Soniox（同时翻译）" }] },
  {
    label: "非同传（只识别，中文由翻译环节出）",
    options: [
      { key: "elevenlabs", label: "ElevenLabs" },
      { key: "soniox", label: "Soniox" },
      { key: "qwen-local", label: "本地 Qwen3-ASR" },
    ],
  },
]

export function choiceKey({ recognizer, translate }: RecognizerChoice): ChoiceKey {
  return recognizer === "soniox" && translate ? "soniox+zh" : recognizer
}

/** `previousTranslate` is kept for the recognizers that have no Chinese switch, so coming back to Soniox does not lose it. */
export function parseChoice(key: ChoiceKey, previousTranslate: boolean): RecognizerChoice {
  if (key === "soniox+zh") return { recognizer: "soniox", translate: true }
  return { recognizer: key, translate: key === "soniox" ? false : previousTranslate }
}
