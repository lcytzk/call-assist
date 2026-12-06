import type { TidyOpening, TidyPrep, TidyResult } from "@api/reply/types"
import { inventedNumbers } from "@api/reply/tidy-numbers"

export type TidyPhase = { name: "idle" } | { name: "working" } | { name: "failed"; message: string }

export interface TidySnapshot {
  phase: TidyPhase
  /** The topic as it was before the last tidy; gone at the next edit of the topic. */
  undoable: boolean
  /** The topic as it was before the last tidy, for showing next to the tidied one; same lifetime as `undoable`. */
  original: string | undefined
  /** Words and phrases from the latest tidy, kept apart from the topic: undoing the tidy text does not touch it. */
  prep: TidyPrep | undefined
  /** What to read out first, from the latest tidy; replaced by the next tidy, dropped by its undo, kept when the preview is cleared. */
  opening: TidyOpening | undefined
  /** Numbers the last tidy added that the original does not have; shown once until dismissed. */
  invented: string[]
}

export interface TidyInitial {
  prep?: TidyPrep
  opening?: TidyOpening
  original?: string
}

type Listener = () => void

/**
 * The tidy flow for the call's topic. It never touches the topic itself: `run` hands the tidied
 * text back for the caller to apply, and `undo` hands back what the topic was before.
 */
export class TopicTidy {
  private phase: TidyPhase = { name: "idle" }
  private undoText: string | undefined
  private running: AbortController | undefined
  private prep: TidyPrep | undefined
  private opening: TidyOpening | undefined
  private invented: string[] = []
  private snapshot: TidySnapshot
  private readonly listeners = new Set<Listener>()

  private readonly request: (topic: string, signal: AbortSignal) => Promise<TidyResult>

  constructor(request: (topic: string, signal: AbortSignal) => Promise<TidyResult>, initial: TidyInitial = {}) {
    this.request = request
    this.prep = initial.prep
    this.opening = initial.opening
    this.undoText = initial.original?.trim() ? initial.original : undefined
    this.snapshot = this.build()
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): TidySnapshot => this.snapshot

  /** The tidied topic, or undefined when nothing came of it (empty topic, busy, cancelled, failed). */
  async run(topic: string): Promise<string | undefined> {
    if (!topic.trim() || this.phase.name === "working") return undefined
    const controller = new AbortController()
    this.running = controller
    this.set({ name: "working" })
    try {
      const { tidy, prep, opening } = await this.request(topic, controller.signal)
      if (this.running !== controller) return undefined
      if (!tidy.trim()) {
        this.phase = { name: "failed", message: "整理结果是空的" }
        this.publish()
        return undefined
      }
      this.prep = prep.words.length || prep.phrases.length ? prep : undefined
      this.opening = opening?.sentences.length ? opening : undefined
      this.undoText = topic
      this.invented = inventedNumbers(topic, tidy)
      this.set({ name: "idle" })
      return tidy
    } catch (error) {
      if (this.running === controller) this.set({ name: "failed", message: error instanceof Error ? error.message : String(error) })
      return undefined
    } finally {
      if (this.running === controller) this.running = undefined
    }
  }

  cancel(): void {
    this.running?.abort()
    this.running = undefined
    this.set({ name: "idle" })
  }

  clearWords(): void {
    this.keepPrep({ words: [], phrases: this.prep?.phrases ?? [] })
  }

  clearPhrases(): void {
    this.keepPrep({ words: this.prep?.words ?? [], phrases: [] })
  }

  clearOpening(): void {
    this.opening = undefined
    this.publish()
  }

  /** Everything a tidy produced, and a tidy still running; the topic text itself is the caller's. */
  clearAll(): void {
    this.running?.abort()
    this.running = undefined
    this.phase = { name: "idle" }
    this.prep = undefined
    this.opening = undefined
    this.undoText = undefined
    this.invented = []
    this.publish()
  }

  private keepPrep(prep: TidyPrep): void {
    this.prep = prep.words.length || prep.phrases.length ? prep : undefined
    this.publish()
  }

  discard(): void {
    this.set({ name: "idle" })
  }

  dismissInvented(): void {
    if (!this.invented.length) return
    this.invented = []
    this.publish()
  }

  undo(): string | undefined {
    const text = this.undoText
    this.undoText = undefined
    this.opening = undefined
    this.invented = []
    this.publish()
    return text
  }

  topicEdited(): void {
    if (this.undoText === undefined && !this.invented.length) return
    this.undoText = undefined
    this.invented = []
    this.publish()
  }

  private set(phase: TidyPhase): void {
    this.phase = phase
    this.publish()
  }

  private build(): TidySnapshot {
    return { phase: this.phase, undoable: this.undoText !== undefined, original: this.undoText, prep: this.prep, opening: this.opening, invented: this.invented }
  }

  private publish(): void {
    this.snapshot = this.build()
    this.listeners.forEach((listener) => listener())
  }
}
