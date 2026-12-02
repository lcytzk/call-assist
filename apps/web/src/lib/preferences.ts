import type { SourceId } from "@api/types"
import { ORDINARY_CALL, PHONE_SOUND } from "./sources"

const KEY = "call-assist.preferences"

export interface Preferences {
  source?: string
  serial?: string
  autoGain?: boolean
  recognizer?: string
  recognize?: boolean
  suggestReply?: boolean
  translateByModel?: boolean
  /** Written before recognition and replies were chosen apart; only read to migrate. */
  scheme?: string
  sttProvider?: string
  translate?: boolean
  keyterms?: string
  topic?: string
  replyProvider?: string
  deepseekModel?: string
  difficulty?: string
  /** The user's own microphone as a second input; on unless switched off. */
  micEnabled?: boolean
  micDeviceId?: string
}

export function loadPreferences(): Preferences {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Preferences
  } catch {
    return {}
  }
}

export function savePreferences(preferences: Preferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences))
  } catch {
    // private windows and blocked storage just forget the choice
  }
}

export function savedSource(preferences: Preferences): SourceId {
  return preferences.source === ORDINARY_CALL ? ORDINARY_CALL : PHONE_SOUND
}

export function parseKeyterms(text: string): string[] {
  return text
    .split(/[,，、\n]/)
    .map((term) => term.trim())
    .filter(Boolean)
}
