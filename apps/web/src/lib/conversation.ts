import type { ReplyInput, ReplyMode, ReplyTurn } from "@api/reply/types"
import type { Reading } from "@api/kana/types"
import type { ProviderId } from "@api/stt/types"
import type { ServerMessage, TranscriptEntry } from "@api/types"
import type { ReplyOutcome } from "./reply-client"
import { ReplyFailure } from "./reply-client"

export type SttState = "off" | "unconfigured" | "connecting" | "live" | "reconnecting" | "closed" | "error"

export interface SttStatus {
  state: SttState
  provider?: ProviderId
  message?: string
  reconnects?: number
  /** The latest non-fatal error from the recogniser, verbatim. */
  error?: string
}

export interface ConversationSnapshot {
  entries: readonly TranscriptEntry[]
  partial: string
  stt: SttStatus
  /** Entry id -> when its model call began. */
  pending: Readonly<Record<string, number>>
  /** Entry id -> what that call is for: a suggested reply, or only the Chinese. */
  pendingMode: Readonly<Record<string, ReplyMode>>
  /** A reason replies cannot be had at all (model off, no key): shown once in the reply panel. */
  blocked?: { code: string; message: string }
  notes: readonly string[]
}

export interface ConversationContext {
  topic: string
  keyterms: string[]
  difficulty?: ReplyInput["difficulty"]
  /** Off: a line of the other side is only translated, the one model call per line stays. */
  suggestReply: boolean
  /** The recogniser delivers the Chinese itself, so a recognised line needs no model call when suggestions are off. */
  providerTranslates: boolean
}

export interface ConversationDeps {
  requestReply(input: ReplyInput, mode: ReplyMode): Promise<ReplyOutcome>
  readKana(text: string): Promise<Reading | undefined>
  /** Tells the backend about an entry, so it is saved with the recording. */
  sendEntry(patch: Partial<TranscriptEntry> & { id: string }): void
  context(): ConversationContext
  now?(): number
}

const MAX_CONCURRENT_CALLS = 2
const EMPTY_STT: SttStatus = { state: "off" }

type Listener = () => void

/** The live call as the page sees it: the lines, the one being said, and the replies the model gives. */
export class Conversation {
  private entries: TranscriptEntry[] = []
  private partial = ""
  private stt: SttStatus = EMPTY_STT
  private pending: Record<string, number> = {}
  private modes: Record<string, ReplyMode> = {}
  private blocked?: { code: string; message: string }
  private notes: string[] = []
  private manualCounter = 0
  private snapshot!: ConversationSnapshot
  private readonly listeners = new Set<Listener>()
  private readonly waiting: string[] = []
  private running = 0

  private readonly deps: ConversationDeps

  constructor(deps: ConversationDeps) {
    this.deps = deps
    this.publish()
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  getSnapshot = (): ConversationSnapshot => this.snapshot

  private publish(): void {
    this.snapshot = {
      entries: [...this.entries],
      partial: this.partial,
      stt: this.stt,
      pending: { ...this.pending },
      pendingMode: { ...this.modes },
      blocked: this.blocked,
      notes: [...this.notes],
    }
    for (const listener of this.listeners) listener()
  }

  reset(): void {
    this.entries = []
    this.partial = ""
    this.notes = []
    this.pending = {}
    this.modes = {}
    this.waiting.length = 0
    this.manualCounter = 0
    this.publish()
  }

  /** The backend's messages about the transcript. */
  handleServer(message: ServerMessage): void {
    switch (message.type) {
      case "partial":
        this.partial = message.text
        break
      case "final":
        this.partial = ""
        if (!this.entries.some((entry) => entry.id === message.entry.id)) {
          this.entries.push(message.entry)
          this.requestAutomatically(message.entry.id)
        }
        break
      case "entry_update":
        this.entries = this.entries.map((entry) => (entry.id === message.id ? { ...entry, ...message.patch } : entry))
        break
      case "stt_status":
        this.stt = {
          ...this.stt,
          state: message.state,
          provider: message.provider ?? this.stt.provider,
          message: message.message,
          reconnects: message.reconnects ?? this.stt.reconnects,
        }
        if (message.state === "live") this.stt = { ...this.stt, error: undefined }
        break
      case "stt_error":
        this.stt = { ...this.stt, error: message.message }
        break
      default:
        return
    }
    this.publish()
  }

  /** The other party's line typed by hand: it goes through the same path as one from speech recognition. */
  async addManual(text: string): Promise<void> {
    const trimmed = text.trim()
    if (!trimmed) return
    const at = this.now()
    const entry: TranscriptEntry = {
      id: `m${++this.manualCounter}`,
      speaker: "other",
      source: "manual",
      text: trimmed,
      startMs: at,
      endMs: at,
      timing: "manual",
    }
    this.entries.push(entry)
    this.publish()
    entry.reading = await this.deps.readKana(trimmed)
    this.patchLocal(entry.id, { reading: entry.reading })
    this.deps.sendEntry({
      id: entry.id,
      speaker: "other",
      source: "manual",
      text: trimmed,
      reading: entry.reading,
    })
    this.requestAutomatically(entry.id)
  }

  /** The user's terse Chinese: one model call turns it into a Japanese reply. */
  submitIntent(text: string): void {
    const trimmed = text.trim()
    if (!trimmed) return
    const at = this.now()
    const entry: TranscriptEntry = {
      id: `u${++this.manualCounter}`,
      speaker: "me",
      source: "typed",
      kind: "intent",
      text: trimmed,
      startMs: at,
      endMs: at,
      timing: "manual",
    }
    this.entries.push(entry)
    this.deps.sendEntry({
      id: entry.id,
      speaker: "me",
      source: "typed",
      kind: "intent",
      text: trimmed,
    })
    this.publish()
    this.enqueue(entry.id, "reply")
  }

  /** A standing instruction for the replies that follow; no model call. */
  addNote(text: string): void {
    const trimmed = text.trim()
    if (!trimmed) return
    const at = this.now()
    const entry: TranscriptEntry = {
      id: `n${++this.manualCounter}`,
      speaker: "me",
      source: "typed",
      kind: "note",
      text: trimmed,
      startMs: at,
      endMs: at,
      timing: "manual",
    }
    this.entries.push(entry)
    this.notes.push(trimmed)
    this.deps.sendEntry({
      id: entry.id,
      speaker: "me",
      source: "typed",
      kind: "note",
      text: trimmed,
    })
    this.publish()
  }

  /** An explicit ask for a suggested reply, whatever the switch says. */
  regenerate(id: string): void {
    this.blocked = undefined
    this.patchLocal(id, { replyError: undefined })
    this.enqueue(id, "reply")
  }

  private requestAutomatically(id: string): void {
    if (this.blocked) return
    const { suggestReply, providerTranslates } = this.deps.context()
    if (suggestReply) return this.enqueue(id, "reply")
    const fromRecogniser = this.entries.find((entry) => entry.id === id)?.source === "stt"
    if (providerTranslates && fromRecogniser) return
    this.enqueue(id, "translate")
  }

  private enqueue(id: string, mode: ReplyMode): void {
    if (this.pending[id] !== undefined || this.waiting.includes(id)) return
    this.pending[id] = this.now()
    this.modes[id] = mode
    this.waiting.push(id)
    this.publish()
    this.drain()
  }

  private drain(): void {
    while (this.running < MAX_CONCURRENT_CALLS && this.waiting.length) {
      const id = this.waiting.shift()!
      this.running++
      void this.call(id).finally(() => {
        this.running--
        this.drain()
      })
    }
  }

  private inputFor(id: string): ReplyInput | undefined {
    const index = this.entries.findIndex((entry) => entry.id === id)
    if (index < 0) return undefined
    const entry = this.entries[index]
    const { topic, keyterms, difficulty } = this.deps.context()
    const turns: ReplyTurn[] = this.entries
      .slice(0, index)
      .filter((earlier) => earlier.kind !== "note")
      .map((earlier) => ({
        speaker: earlier.speaker,
        text: earlier.text,
        replyJa: earlier.reply?.ja,
      }))
    const notes = this.entries
      .slice(0, index)
      .filter((earlier) => earlier.kind === "note")
      .map((note) => note.text)
    return {
      topic,
      keyterms,
      notes,
      turns,
      difficulty,
      target: entry.speaker === "me" ? { kind: "intent", text: entry.text } : { kind: "other", text: entry.text },
    }
  }

  private async call(id: string): Promise<void> {
    const input = this.inputFor(id)
    const mode = this.modes[id] ?? "reply"
    const startedAt = this.pending[id] ?? this.now()
    try {
      if (!input) return
      const { result } = await this.deps.requestReply(input, mode)
      const elapsedMs = this.now() - startedAt
      const entry = this.entries.find((candidate) => candidate.id === id)
      const zh = entry?.speaker === "me" ? undefined : result.their_zh || undefined
      const patch: Partial<TranscriptEntry> =
        mode === "translate" ? { zh, zhMs: elapsedMs, replyError: undefined } : { reply: result.reply, replyMs: elapsedMs, zh, replyError: undefined }
      this.patchLocal(id, patch)
      this.deps.sendEntry({
        id,
        ...(patch.reply ? { reply: patch.reply, replyMs: elapsedMs } : {}),
        ...(mode === "translate" ? { zhMs: elapsedMs } : {}),
        ...(patch.zh ? { zh: patch.zh } : {}),
      })
    } catch (error) {
      const failure = error instanceof ReplyFailure ? error : new ReplyFailure("failed", error instanceof Error ? error.message : String(error))
      if (failure.blocked) {
        this.blocked = { code: failure.code, message: failure.message }
        this.patchLocal(id, { replyError: undefined })
        this.waiting.length = 0
        for (const key of Object.keys(this.pending)) {
          if (key === id) continue
          delete this.pending[key]
          delete this.modes[key]
        }
      } else {
        this.patchLocal(id, { replyError: failure.message })
        this.deps.sendEntry({ id, replyError: failure.message })
      }
    } finally {
      delete this.pending[id]
      delete this.modes[id]
      this.publish()
    }
  }

  private patchLocal(id: string, patch: Partial<TranscriptEntry>): void {
    this.entries = this.entries.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry))
    this.publish()
  }
}

/** The entry whose reply the big panel shows: the newest one that has a reply, or is waiting for one (a translate-only call is not waiting for a reply). */
export function currentReplyEntry(snapshot: ConversationSnapshot): TranscriptEntry | undefined {
  for (let index = snapshot.entries.length - 1; index >= 0; index--) {
    const entry = snapshot.entries[index]
    if (entry.kind === "note") continue
    if (entry.reply || snapshot.pendingMode[entry.id] === "reply" || entry.replyError) return entry
  }
  return undefined
}
