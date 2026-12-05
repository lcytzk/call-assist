import type { LocalTtsStatus } from "../local-tts/types.ts"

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
}

export interface Synthesized {
  id: string
  durationMs: number
  synthMs: number
}
