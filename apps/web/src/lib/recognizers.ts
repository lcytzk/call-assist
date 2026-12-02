export type RecognizerId = "elevenlabs" | "qwen" | "soniox"

export interface Recognizer {
  id: RecognizerId
  label: string
  summary: string
  tag?: string
  keyName: string
  /** Short name for the one-line status. */
  shortName: string
  /** The provider can also return the Chinese itself, switched on in settings. */
  translateOption?: boolean
}

export const RECOGNIZERS: Recognizer[] = [
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    summary: "Scribe v2 Realtime",
    tag: "免费起步",
    keyName: "ELEVENLABS_API_KEY",
    shortName: "ElevenLabs",
  },
  {
    id: "qwen",
    label: "阿里 Qwen",
    summary: "Qwen3-ASR，国内外都能用",
    keyName: "DASHSCOPE_API_KEY",
    shortName: "阿里 Qwen",
  },
  {
    id: "soniox",
    label: "Soniox",
    summary: "可同时出中文",
    keyName: "SONIOX_API_KEY",
    shortName: "Soniox",
    translateOption: true,
  },
]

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
  if (configured?.[recognizerById("qwen").keyName]) return "qwen"
  return "elevenlabs"
}
