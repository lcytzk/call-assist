import type { Preferences } from "./preferences"

export interface SpeakSettings {
  output: "phone" | "mac"
  synthesize: boolean
  synthTiming: "auto" | "manual"
  playTiming: "auto" | "manual"
  strategy: "keep-open" | "per-utterance"
  autoInject: boolean
  prewarm: boolean
}

export const DEFAULT_SPEAK_SETTINGS: SpeakSettings = {
  output: "phone",
  synthesize: true,
  synthTiming: "auto",
  playTiming: "manual",
  strategy: "keep-open",
  autoInject: true,
  prewarm: true,
}

export function savedSpeakSettings(preferences: Preferences): SpeakSettings {
  const saved = preferences.speak ?? {}
  const pick = <K extends keyof SpeakSettings>(key: K, allowed: readonly SpeakSettings[K][]): SpeakSettings[K] =>
    allowed.includes(saved[key] as SpeakSettings[K]) ? (saved[key] as SpeakSettings[K]) : DEFAULT_SPEAK_SETTINGS[key]
  return {
    output: pick("output", ["phone", "mac"]),
    synthesize: pick("synthesize", [true, false]),
    synthTiming: pick("synthTiming", ["auto", "manual"]),
    playTiming: pick("playTiming", ["auto", "manual"]),
    strategy: pick("strategy", ["keep-open", "per-utterance"]),
    autoInject: pick("autoInject", [true, false]),
    prewarm: pick("prewarm", [true, false]),
  }
}
