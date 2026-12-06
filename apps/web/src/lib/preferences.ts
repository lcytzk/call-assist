import type { TidyOpening, TidyPrep } from "@api/reply/types"
import type { SourceId } from "@api/types"
import type { SerializedDockview } from "dockview-react"
import { parseDockLayout } from "./dock-layout"
import { ORDINARY_CALL, PHONE_SOUND } from "./sources"
import type { SpeakSettings } from "./speak-settings"

const KEY = "call-assist.preferences"

export interface Preferences {
  source?: string
  serial?: string
  autoGain?: boolean
  recognizer?: string
  recognize?: boolean
  suggestReply?: boolean
  translateByModel?: boolean
  /** Who translates: the chosen model unless this says the one on this machine. */
  translator?: "model" | "plamo"
  /** Written before recognition and replies were chosen apart; only read to migrate. */
  scheme?: string
  sttProvider?: string
  translate?: boolean
  keyterms?: string
  topic?: string
  /** Words and phrases from the latest tidy of the topic; for the user to preview, never sent to the reply model. */
  prep?: TidyPrep
  /** The opening from the latest tidy, kept until the next tidy or an undo of it. */
  opening?: TidyOpening
  /** The opening card is folded to one line. */
  openingCollapsed?: boolean
  /** The topic as it was before the last tidy, so 原文 and 撤销整理 survive a reload. */
  tidyOriginal?: string
  replyProvider?: string
  deepseekModel?: string
  deepseekThinking?: string
  difficulty?: string
  /** The user's own microphone as a second input; on unless switched off. */
  micEnabled?: boolean
  micDeviceId?: string
  /** Hold silence back from the recogniser to save its cost; both off unless chosen. */
  micGate?: boolean
  otherGate?: boolean
  /** Keep the phone's speaker out of the user's line: silence the microphone while the other party speaks; drop lines that repeat theirs. Both off unless chosen. */
  muteMicWhileOther?: boolean
  dropEchoLines?: boolean
  /** Local models are loaded only while a call is on (and a little after); off, they stay loaded as long as they are selected. */
  localOnDemand?: boolean
  /** Let the local recogniser and the local translator take turns on the GPU; off unless chosen. */
  serialLocal?: boolean
  /** How the microphone is recognised: streamed (default) or one utterance at a time. */
  micMode?: "realtime" | "utterance"
  /** How long the other party must be quiet before a reply is suggested. */
  replyPauseMs?: number
  /** What is spoken into the microphone; Chinese is for having it said in Japanese, and only counts while that is on. */
  micLanguage?: "ja" | "zh"
  /** Having Japanese spoken into the call: the master switch, and the debug switches. */
  speakForMe?: boolean
  /** The model that translates the user's Chinese for 代我说日语; unset follows the reply model. */
  speakModel?: "deepseek" | "claude" | "plamo"
  speak?: Partial<SpeakSettings>
  /** Where the call happens: on the phone over USB (default) or in an app on this Mac. */
  callMode?: "phone" | "mac"
  /** The Mac app (bundle id) whose sound is the other party; unset means the call app named by the backend. */
  macApp?: string
  /** The real microphone and the output device chosen for the virtual microphone; unset output means BlackHole. */
  virtualMic?: { micUid?: string; outUid?: string }
  /** The switch panel on the desktop is open, or folded to its rail (default). */
  switchPanelOpen?: boolean
  /** The conversation fills the whole screen; everything else is hidden. */
  conversationPinned?: boolean
  /** How the user arranged the desktop panels; absent means the default arrangement. */
  dockLayout?: SerializedDockview
}

export const REPLY_PAUSE_OPTIONS_MS = [800, 1200, 1500, 2000, 3000]
export const DEFAULT_REPLY_PAUSE_MS = 1500

export function savedReplyPauseMs(preferences: Preferences): number {
  return REPLY_PAUSE_OPTIONS_MS.includes(preferences.replyPauseMs ?? NaN) ? preferences.replyPauseMs! : DEFAULT_REPLY_PAUSE_MS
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

export function savedTidyOriginal(preferences: Preferences): string | undefined {
  return typeof preferences.tidyOriginal === "string" && preferences.tidyOriginal.trim() ? preferences.tidyOriginal : undefined
}

export function savedSwitchPanelOpen(preferences: Preferences): boolean {
  return preferences.switchPanelOpen === true
}

export function savedPinned(preferences: Preferences): boolean {
  return preferences.conversationPinned === true
}

export function savedDockLayout(preferences: Preferences): SerializedDockview | undefined {
  return parseDockLayout(preferences.dockLayout)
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
