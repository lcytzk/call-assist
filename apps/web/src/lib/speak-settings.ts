import type { Preferences } from "./preferences"
import { DEFAULT_PLAMO_SPEAK, type PlamoSpeakSettings, savedPlamoSpeak } from "./plamo-speak"

export interface SpeakSettings {
  output: "phone" | "mac"
  /** Where the speech goes when calling on the Mac: into the virtual microphone, or out of this Mac's speaker. */
  macOutput: "mac-virtual-mic" | "mac"
  synthesize: boolean
  synthTiming: "auto" | "manual"
  playTiming: "auto" | "manual"
  strategy: "keep-open" | "per-utterance"
  autoInject: boolean
  prewarm: boolean
  /** A Chinese line from the microphone is translated when it is finished, instead of waiting for 翻译. */
  autoTranslate: boolean
  backTranslate: boolean
  /** Only used with the local PLaMo as the translation model. */
  plamo: PlamoSpeakSettings
}

export const DEFAULT_SPEAK_SETTINGS: SpeakSettings = {
  output: "phone",
  macOutput: "mac-virtual-mic",
  synthesize: true,
  synthTiming: "auto",
  playTiming: "manual",
  strategy: "keep-open",
  autoInject: true,
  prewarm: true,
  autoTranslate: true,
  backTranslate: true,
  plamo: DEFAULT_PLAMO_SPEAK,
}

export function savedSpeakSettings(preferences: Preferences): SpeakSettings {
  const saved = preferences.speak ?? {}
  const pick = <K extends keyof SpeakSettings>(key: K, allowed: readonly SpeakSettings[K][]): SpeakSettings[K] =>
    allowed.includes(saved[key] as SpeakSettings[K]) ? (saved[key] as SpeakSettings[K]) : DEFAULT_SPEAK_SETTINGS[key]
  return {
    output: pick("output", ["phone", "mac"]),
    macOutput: pick("macOutput", ["mac-virtual-mic", "mac"]),
    synthesize: pick("synthesize", [true, false]),
    synthTiming: pick("synthTiming", ["auto", "manual"]),
    playTiming: pick("playTiming", ["auto", "manual"]),
    strategy: pick("strategy", ["keep-open", "per-utterance"]),
    autoInject: pick("autoInject", [true, false]),
    prewarm: pick("prewarm", [true, false]),
    autoTranslate: pick("autoTranslate", [true, false]),
    backTranslate: pick("backTranslate", [true, false]),
    plamo: savedPlamoSpeak(saved.plamo),
  }
}
