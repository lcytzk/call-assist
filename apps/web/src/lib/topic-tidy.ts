import type { TidyPrep, TidyResult } from "@api/reply/types"

export type TidyPhase =
  | { name: "idle" }
  | { name: "working" }
  | { name: "review"; original: string; draft: string }
  | { name: "failed"; message: string }

export interface TidySnapshot {
  phase: TidyPhase
  /** The topic as it was before the last accepted tidy; gone at the next edit of the topic. */
  undoable: boolean
  /** The topic as it was before the last accepted tidy, for showing next to the tidied one; same lifetime as `undoable`. */
  original: string | undefined
  /** Words and phrases from the latest tidy, kept apart from the topic: accepting or discarding the tidy text does not touch it. */
  prep: TidyPrep | undefined
}

type Listener = () => void

/**
 * The tidy flow for the call's topic. It never touches the topic itself: it hands text back
 * only from `accept` and `undo`, which the user's buttons call.
 */
export class TopicTidy {
  private phase: TidyPhase = { name: "idle" }
  private undoText: string | undefined
  private running: AbortController | undefined
  private prep: TidyPrep | undefined
  private snapshot: TidySnapshot = { phase: this.phase, undoable: false, original: undefined, prep: undefined }
  private readonly listeners = new Set<Listener>()

  private readonly request: (topic: string, signal: AbortSignal) => Promise<TidyResult>

  constructor(request: (topic: string, signal: AbortSignal) => Promise<TidyResult>, initialPrep?: TidyPrep) {
    this.request = request
    this.prep = initialPrep
    this.snapshot = { phase: this.phase, undoable: false, original: undefined, prep: initialPrep }
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): TidySnapshot => this.snapshot

  async run(topic: string): Promise<void> {
    if (!topic.trim() || this.phase.name === "working") return
    const controller = new AbortController()
    this.running = controller
    this.set({ name: "working" })
    try {
      const { tidy, prep } = await this.request(topic, controller.signal)
      if (this.running === controller) {
        this.prep = prep.words.length || prep.phrases.length ? prep : undefined
        this.set({ name: "review", original: topic, draft: tidy })
      }
    } catch (error) {
      if (this.running === controller) this.set({ name: "failed", message: error instanceof Error ? error.message : String(error) })
    } finally {
      if (this.running === controller) this.running = undefined
    }
  }

  cancel(): void {
    this.running?.abort()
    this.running = undefined
    this.set({ name: "idle" })
  }

  clearPrep(): void {
    this.prep = undefined
    this.publish()
  }

  editDraft(draft: string): void {
    if (this.phase.name === "review") this.set({ ...this.phase, draft })
  }

  discard(): void {
    this.set({ name: "idle" })
  }

  /** What to put into the topic, if the user is reviewing a non-empty draft. */
  accept(currentTopic: string): string | undefined {
    if (this.phase.name !== "review" || !this.phase.draft.trim()) return undefined
    const { draft } = this.phase
    this.undoText = currentTopic
    this.set({ name: "idle" })
    return draft
  }

  undo(): string | undefined {
    const text = this.undoText
    this.undoText = undefined
    this.publish()
    return text
  }

  topicEdited(): void {
    if (this.undoText === undefined) return
    this.undoText = undefined
    this.publish()
  }

  private set(phase: TidyPhase): void {
    this.phase = phase
    this.publish()
  }

  private publish(): void {
    this.snapshot = { phase: this.phase, undoable: this.undoText !== undefined, original: this.undoText, prep: this.prep }
    this.listeners.forEach((listener) => listener())
  }
}
