import type { LocalTtsStatus } from "../local-tts/types.ts"

/** `phone` means "to the other party": into the call, with a copy on the Mac for the user, or on the Mac alone when no call is on. */
export type SpeakOutput = "phone" | "mac" | "mac-virtual-mic"
export type InjectStrategy = "keep-open" | "per-utterance"
export type InjectionState = "off" | "ready" | "registered" | "sending" | "error"

export interface InjectionStatus {
  state: InjectionState
  message?: string
}

export interface SpeakConfig {
  enabled: boolean
  /** Off means only the Japanese text is wanted: no engine, no synthesis. */
  synthesize: boolean
  /** Start the engine as soon as the feature is on, so the first sentence is fast. */
  prewarm: boolean
  strategy: InjectStrategy
  /** Injection starts and stops with the call recording; off means the user does it. */
  autoInject: boolean
  /** Set only by a page whose 「本地模型只在通话时载入」 is on: true loads the engine now, false lets it go; absent keeps the engine as 预热引擎 says. */
  hold?: boolean
  serial?: string
}

export interface SpeakStatus {
  config: SpeakConfig
  engine: LocalTtsStatus
  call: { state: "off" | "idle" | "in-call"; pack?: string; message?: string }
  injection: InjectionStatus
  phone?: string
}

export type PlayStatus = "playing" | "not-in-call" | "injection-off" | "not-found" | "error"

export interface PlayResult {
  status: PlayStatus
  durationMs?: number
  startMs?: number
  message?: string
  /** `phone`: the other party hears it (the Mac plays a copy for the user); `mac-only`: no call was on, so only the Mac played it. */
  to?: "phone" | "mac-only"
}

export interface Synthesized {
  id: string
  durationMs: number
  synthMs: number
}
