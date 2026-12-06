import type { Reading } from "@api/kana/types"
import type { SpeakInput, SpeakTranslation } from "@api/reply/types"
import type { PlayResult, SpeakOutput, Synthesized } from "@api/speak/types"
import type { SpeakModel } from "./speak-model"
import type { SpeakSettings } from "./speak-settings"

export type SpeakLineState = "draft" | "translating" | "translated" | "synthesizing" | "ready" | "playing" | "played" | "not-in-call" | "error"
export type FailedStep = "translate" | "synthesize" | "play"

export interface SpeakLine {
  id: string
  /** What the user said, in Chinese. */
  zh: string
  state: SpeakLineState
  ja?: string
  reading?: Reading
  /** The Japanese read back into Chinese, so the meaning can be checked. */
  back?: string
  note?: string
  audioId?: string
  durationMs?: number
  output?: SpeakOutput
  /** Played on the Mac alone because no call was on, so the other party did not hear it. */
  macOnly?: boolean
  message?: string
  failedStep?: FailedStep
  /** The Japanese was changed by hand, so the back-translation no longer describes it. */
  edited?: boolean
  said: boolean
  model?: string
  /** Who translated it, kept with the line so a later change of the setting does not relabel it. */
  engine?: SpeakModel
  translateMs?: number
  synthMs?: number
}

export interface SpeakFlowSettings extends Pick<SpeakSettings, "synthesize" | "synthTiming" | "playTiming" | "autoTranslate" | "backTranslate"> {
  leadIn?: number
  enabled: boolean
  output: SpeakOutput
}

export interface SpeakFlowDeps {
  settings(): SpeakFlowSettings
  context(): Pick<SpeakInput, "topic" | "keyterms" | "difficulty">
  turns(except?: string): SpeakInput["turns"]
  translate(input: SpeakInput): Promise<{ result: SpeakTranslation; roundTripMs: number; engine?: SpeakModel }>
  readKana(text: string): Promise<Reading | undefined>
  synthesize(text: string): Promise<Synthesized>
  play(id: string, output: SpeakOutput): Promise<PlayResult>
  /** The line joins the conversation as the user's turn (and is saved with the recording). */
  record(line: { id: string; ja: string; reading?: Reading; zh?: string; fromZh: string; said: boolean; engine?: SpeakModel }): void
}

export interface SpeakFlowSnapshot {
  lines: readonly SpeakLine[]
}

export const KEPT_LINES = 6
const BUSY: SpeakLineState[] = ["translating", "synthesizing", "playing"]

type Listener = () => void

/** The lines the user has had said for them, each moving from Chinese through Japanese to audio as far as the switches let it go by itself. */
export class SpeakFlow {
  private lines: SpeakLine[] = []
  private snapshot: SpeakFlowSnapshot = { lines: [] }
  private readonly listeners = new Set<Listener>()
  private counter = 0
  private readonly base = Math.random().toString(36).slice(2, 6)

  private readonly deps: SpeakFlowDeps

  constructor(deps: SpeakFlowDeps) {
    this.deps = deps
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  getSnapshot = (): SpeakFlowSnapshot => this.snapshot

  private update(id: string, patch: Partial<SpeakLine>): void {
    this.lines = this.lines.map((line) => (line.id === id ? { ...line, ...patch } : line))
    this.publish()
  }

  private publish(): void {
    this.snapshot = { lines: this.lines }
    for (const listener of this.listeners) listener()
  }

  private find(id: string): SpeakLine | undefined {
    return this.lines.find((line) => line.id === id)
  }

  reset(): void {
    this.lines = []
    this.publish()
  }

  /** Chinese from the microphone: translated at once only when 说完自动翻译 is on. */
  hear(text: string): void {
    const { enabled, autoTranslate } = this.deps.settings()
    if (enabled) this.submit(text, autoTranslate)
  }

  /** Chinese the user typed, or a draft that waits for 翻译. */
  submit(text: string, translateNow = true): string | undefined {
    const zh = text.trim()
    if (!zh || !this.deps.settings().enabled) return undefined
    const id = `sp${this.base}${++this.counter}`
    this.lines = [...this.lines, { id, zh, state: "draft" as const, said: false }].slice(-KEPT_LINES)
    this.publish()
    if (translateNow) void this.translate(id)
    return id
  }

  /** The recognised Chinese corrected by hand: the same line is translated again (a draft still waits for 翻译); one that was already said is not played again by itself. */
  async editOriginal(id: string, zh: string): Promise<void> {
    const line = this.find(id)
    const text = zh.trim()
    if (!line || !text || text === line.zh || BUSY.includes(line.state)) return
    this.update(id, { zh: text })
    if (line.state !== "draft") await this.translate(id, !line.said)
  }

  async translate(id: string, playAfter = true): Promise<void> {
    const line = this.find(id)
    if (!line || BUSY.includes(line.state)) return
    const { backTranslate } = this.deps.settings()
    this.update(id, { state: "translating", message: undefined, failedStep: undefined, audioId: undefined, said: false })
    try {
      const { topic, keyterms, difficulty } = this.deps.context()
      const { result, roundTripMs, engine } = await this.deps.translate({ text: line.zh, topic, keyterms, difficulty, turns: this.deps.turns(id), backTranslate })
      this.update(id, { state: "translated", ja: result.ja, reading: result.reading, back: result.zh || undefined, note: result.note, model: result.model, engine, translateMs: roundTripMs, edited: false })
      this.deps.record({ id, ja: result.ja, reading: result.reading, zh: result.zh || undefined, fromZh: line.zh, said: false, engine })
    } catch (error) {
      return this.fail(id, "translate", error)
    }
    const { synthesize, synthTiming } = this.deps.settings()
    if (synthesize && synthTiming === "auto") await this.synthesize(id, playAfter ? undefined : false)
  }

  /** The Japanese edited by hand: the sound made from the old text is dropped. */
  async edit(id: string, ja: string): Promise<void> {
    const line = this.find(id)
    const text = ja.trim()
    if (!line || !text || BUSY.includes(line.state)) return
    if (text === line.ja) return
    const reading = await this.deps.readKana(text)
    this.update(id, { state: "translated", ja: text, reading, back: undefined, edited: true, audioId: undefined, message: undefined, failedStep: undefined })
    this.deps.record({ id, ja: text, reading, zh: undefined, fromZh: line.zh, said: line.said, engine: line.engine })
    const { synthesize, synthTiming } = this.deps.settings()
    if (synthesize && synthTiming === "auto") await this.synthesize(id)
  }

  async synthesize(id: string, thenPlay = this.deps.settings().playTiming === "auto"): Promise<void> {
    const line = this.find(id)
    if (!line?.ja || BUSY.includes(line.state)) return
    this.update(id, { state: "synthesizing", message: undefined, failedStep: undefined })
    try {
      const made = await this.deps.synthesize(line.ja)
      this.update(id, { state: "ready", audioId: made.id, durationMs: made.durationMs, synthMs: made.synthMs })
    } catch (error) {
      return this.fail(id, "synthesize", error)
    }
    if (thenPlay) await this.play(id)
  }

  async play(id: string): Promise<void> {
    const line = this.find(id)
    if (!line?.ja || BUSY.includes(line.state)) return
    if (!line.audioId) return this.synthesize(id, true)
    const { output } = this.deps.settings()
    const audioId = line.audioId
    this.update(id, { state: "playing", message: undefined, failedStep: undefined, output, macOnly: false })
    let result: PlayResult
    try {
      result = await this.deps.play(audioId, output)
    } catch (error) {
      return this.fail(id, "play", error)
    }
    if (result.status === "playing") {
      const said = result.to !== "mac-only"
      this.update(id, { state: "played", said, macOnly: !said })
      this.deps.record({ id, ja: line.ja, reading: line.reading, zh: line.back, fromZh: line.zh, said, engine: line.engine })
    } else if (result.status === "not-in-call" || result.status === "injection-off") this.update(id, { state: "not-in-call", message: result.message })
    else if (result.status === "not-found") this.update(id, { state: "translated", audioId: undefined, message: result.message })
    else this.update(id, { state: "error", failedStep: "play", message: result.message ?? "播放失败" })
  }

  dismiss(id: string): void {
    this.lines = this.lines.filter((line) => line.id !== id)
    this.publish()
  }

  private fail(id: string, step: FailedStep, error: unknown): void {
    this.update(id, { state: "error", failedStep: step, message: error instanceof Error ? error.message : String(error) })
  }
}
