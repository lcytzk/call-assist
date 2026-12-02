export type TidyPhase =
  | { name: "idle" }
  | { name: "working" }
  | { name: "review"; original: string; draft: string }
  | { name: "failed"; message: string }

export interface TidySnapshot {
  phase: TidyPhase
  /** The topic as it was before the last accepted tidy; gone at the next edit of the topic. */
  undoable: boolean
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
  private snapshot: TidySnapshot = { phase: this.phase, undoable: false }
  private readonly listeners = new Set<Listener>()

  private readonly request: (topic: string, signal: AbortSignal) => Promise<string>

  constructor(request: (topic: string, signal: AbortSignal) => Promise<string>) {
    this.request = request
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
      const draft = await this.request(topic, controller.signal)
      if (this.running === controller) this.set({ name: "review", original: topic, draft })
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
    this.snapshot = { phase: this.phase, undoable: this.undoText !== undefined }
    this.listeners.forEach((listener) => listener())
  }
}
