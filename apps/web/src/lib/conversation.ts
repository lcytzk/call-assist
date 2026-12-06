import type { ReplyInput, ReplyMode, ReplyTurn } from "@api/reply/types"
import type { Reading } from "@api/kana/types"
import type { RecognitionId } from "@api/stt/types"
import type { ServerMessage, TranscriptEntry } from "@api/types"
import type { ReplyOutcome } from "./reply-client"
import { ReplyFailure } from "./reply-client"
import { automaticMode, type ModelSwitches, modelTranslates } from "./model-use"

export type SttState = "off" | "unconfigured" | "connecting" | "live" | "reconnecting" | "closed" | "error"

export interface SttStatus {
  state: SttState
  provider?: RecognitionId
  message?: string
  reconnects?: number
  /** The latest non-fatal error from the recogniser, verbatim. */
  error?: string
}

export interface ConversationSnapshot {
  entries: readonly TranscriptEntry[]
  /** What the other party is saying right now. */
  partial: string
  /** What the user is saying right now (own microphone). */
  partialMe: string
  stt: SttStatus
  /** The user's own microphone recogniser. */
  sttMe: SttStatus
  /** The user's lines (utterance mode) that were heard but not recognised yet; the entry in `entries` is a placeholder with no text. */
  recognizing: Readonly<Record<string, { error?: string }>>
  /** Entry id -> when its model call began. */
  pending: Readonly<Record<string, number>>
  /** Entry id -> what that call is for: a suggested reply, or only the Chinese. */
  pendingMode: Readonly<Record<string, ReplyMode>>
  /** Entry id -> the model is also producing the Chinese of that line. */
  translating: Readonly<Record<string, boolean>>
  /** Entry id -> the model on this machine is translating that line. */
  localPending: Readonly<Record<string, boolean>>
  /** The other party's newest line, whose suggested reply waits until they have been quiet for a while. */
  awaitingPauseFor?: string
  /** A reason replies cannot be had at all (model off, no key): shown once in the reply panel. */
  blocked?: { code: string; message: string }
  /** Counts the fresh starts (开始, 重新开始对话), for things kept per call outside the conversation. */
  epoch: number
}

export interface ConversationContext extends ModelSwitches {
  topic: string
  keyterms: string[]
  /** The prepared opening, Japanese only. */
  opening?: string
  difficulty?: ReplyInput["difficulty"]
  /** How long the other party must be quiet before a suggested reply is asked for; 0 asks at once. */
  replyPauseMs: number
  /** Chinese comes only from the model on this machine; no cloud model is ever asked to translate. */
  localTranslation?: boolean
}

import type { PlamoSpeakRequest } from "./plamo-speak"

export interface LocalSentence {
  text: string
  context?: string
  /** Changes when the conversation starts over. */
  conversation: number
  /** Which way; the other party's Japanese into Chinese when absent. */
  direction?: "ja-zh" | "zh-ja"
  /** Translated without the conversation's history and kept out of it. */
  standalone?: boolean
  /** Chinese into Japanese: the model's own parameters for it. */
  speak?: PlamoSpeakRequest
}

export interface ConversationDeps {
  /** Resolves with the whole translation; `onText` gets what there is so far. */
  translateLocal?(sentence: LocalSentence, onText: (zh: string) => void): Promise<string>
  resetLocal?(): void
  /** The user said something in Chinese on the microphone, to have it said in Japanese. */
  onChineseLine?(text: string): void
  onReset?(): void
  requestReply(input: ReplyInput, mode: ReplyMode): Promise<ReplyOutcome>
  readKana(text: string): Promise<Reading | undefined>
  /** Tells the backend about an entry, so it is saved with the recording. */
  sendEntry(patch: Partial<TranscriptEntry> & { id: string }): void
  context(): ConversationContext
  now?(): number
  setTimer?(run: () => void, ms: number): unknown
  clearTimer?(handle: unknown): void
}

const MAX_CONCURRENT_CALLS = 2
const EMPTY_STT: SttStatus = { state: "off" }

type Listener = () => void

/** The live call as the page sees it: the lines, the one being said, and the replies the model gives. */
export class Conversation {
  private entries: TranscriptEntry[] = []
  private partial = ""
  private partialMe = ""
  private stt: SttStatus = EMPTY_STT
  private sttMe: SttStatus = EMPTY_STT
  private recognizing: Record<string, { error?: string }> = {}
  /** Utterance results arrive late, so once one has been heard the lines are kept in the order they were spoken. */
  private orderedByStart = false
  private pending: Record<string, number> = {}
  private modes: Record<string, ReplyMode> = {}
  private translating: Record<string, boolean> = {}
  private blocked?: { code: string; message: string }
  private localPending: Record<string, boolean> = {}
  /** Other-party lines heard since the last reply was asked for, oldest first; the last one gets the reply once the pause has passed. */
  private awaiting: string[] = []
  private pauseTimer: unknown
  private earlierIds: Record<string, string[]> = {}
  private manualCounter = 0
  /** Model calls already in flight when the conversation starts over must not write into the new one. */
  private epoch = 0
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
      partialMe: this.partialMe,
      stt: this.stt,
      sttMe: this.sttMe,
      recognizing: { ...this.recognizing },
      pending: { ...this.pending },
      pendingMode: { ...this.modes },
      translating: { ...this.translating },
      localPending: { ...this.localPending },
      awaitingPauseFor: this.awaiting.at(-1),
      blocked: this.blocked,
      epoch: this.epoch,
    }
    for (const listener of this.listeners) listener()
  }

  /** Starts the conversation over: nothing said so far counts, and answers still on their way are dropped. */
  reset(): void {
    this.epoch++
    this.stopPauseTimer()
    this.awaiting = []
    this.earlierIds = {}
    this.entries = []
    this.partial = ""
    this.partialMe = ""
    this.recognizing = {}
    this.orderedByStart = false
    this.pending = {}
    this.modes = {}
    this.translating = {}
    this.waiting.length = 0
    this.manualCounter = 0
    this.localPending = {}
    this.deps.resetLocal?.()
    this.deps.onReset?.()
    this.publish()
  }

  /** The backend's messages about the transcript. */
  handleServer(message: ServerMessage): void {
    switch (message.type) {
      case "partial":
        if (message.speaker === "me") {
          this.partialMe = message.text
          if (message.text) this.cancelPause()
        } else {
          this.partial = message.text
          if (message.text && this.awaiting.length) this.startPauseTimer()
        }
        break
      case "final": {
        const mine = message.entry.speaker === "me"
        if (mine) {
          this.partialMe = ""
          // an utterance's own start already cancelled the wait; its late result must not cancel one for lines spoken since
          if (!this.recognizing[message.entry.id]) this.cancelPause()
        } else this.partial = ""
        const known = this.entries.findIndex((entry) => entry.id === message.entry.id)
        if (known >= 0 && this.recognizing[message.entry.id]) {
          this.entries[known] = message.entry
          delete this.recognizing[message.entry.id]
          if (!mine) this.requestAutomatically(message.entry.id)
          else this.hearChinese(message.entry)
        } else if (known < 0) {
          this.place(message.entry)
          if (!mine) this.requestAutomatically(message.entry.id)
          else this.hearChinese(message.entry)
        }
        break
      }
      case "utterance_pending": {
        const speaker = message.speaker ?? "me"
        // the user speaking makes the awaited reply moot; the other party going on only means it has to wait longer
        if (speaker === "me") this.cancelPause()
        else this.stopPauseTimer()
        if (this.entries.some((entry) => entry.id === message.id)) break
        this.orderedByStart = true
        this.place({ id: message.id, speaker, source: "stt", text: "", startMs: message.startMs, endMs: message.startMs, timing: "estimated" })
        this.recognizing[message.id] = {}
        break
      }
      case "utterance_discard":
        if (!this.recognizing[message.id]) return
        delete this.recognizing[message.id]
        this.entries = this.entries.filter((entry) => entry.id !== message.id)
        this.resumePause()
        break
      case "utterance_error":
        if (!this.recognizing[message.id]) return
        this.recognizing[message.id] = { error: message.message }
        this.resumePause()
        break
      case "entry_update":
        this.entries = this.entries.map((entry) => (entry.id === message.id ? { ...entry, ...message.patch } : entry))
        break
      case "stt_status": {
        const mine = message.speaker === "me"
        const current = mine ? this.sttMe : this.stt
        let next: SttStatus = {
          ...current,
          state: message.state,
          provider: message.provider ?? current.provider,
          message: message.message,
          reconnects: message.reconnects ?? current.reconnects,
        }
        if (message.state === "live") next = { ...next, error: undefined }
        if (mine) this.sttMe = next
        else this.stt = next
        break
      }
      case "stt_error":
        if (message.speaker === "me") this.sttMe = { ...this.sttMe, error: message.message }
        else this.stt = { ...this.stt, error: message.message }
        break
      default:
        return
    }
    this.publish()
  }

  private place(entry: TranscriptEntry): void {
    if (!this.orderedByStart) return void this.entries.push(entry)
    let at = this.entries.length
    while (at > 0 && this.entries[at - 1].timing !== "manual" && this.entries[at - 1].startMs > entry.startMs) at--
    this.entries.splice(at, 0, entry)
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
    this.requestAutomatically(entry.id, true)
  }

  private hearChinese(entry: TranscriptEntry): void {
    if (entry.lang === "zh" && entry.text.trim()) this.deps.onChineseLine?.(entry.text.trim())
  }

  /** A line said for the user: its Japanese is what the other party hears, so it counts as the user's turn once it has been said. */
  recordSpeakLine(line: { id: string; ja: string; reading?: Reading; zh?: string; fromZh: string; said: boolean; engine?: TranscriptEntry["engine"] }): void {
    const known = this.entries.some((entry) => entry.id === line.id)
    const fields = { text: line.ja, reading: line.reading, zh: line.zh, fromZh: line.fromZh, said: line.said, engine: line.engine }
    if (known) this.patchLocal(line.id, fields)
    else {
      const at = this.now()
      this.entries.push({ id: line.id, speaker: "me", source: "typed", kind: "speak", startMs: at, endMs: at, timing: "manual", ...fields })
      this.publish()
    }
    this.deps.sendEntry({ id: line.id, speaker: "me", source: "typed", kind: "speak", ...fields })
  }

  /** The call so far as the model gets it, for translating something the user says now; `except` is the line being translated again. */
  turnsForSpeak(except?: string): ReplyTurn[] {
    return this.turnsOf(this.entries.filter((entry) => entry.id !== except))
  }

  private turnsOf(entries: readonly TranscriptEntry[]): ReplyTurn[] {
    return entries
      .filter((entry) => !this.recognizing[entry.id] && entry.lang !== "zh")
      .map((entry) => ({
        speaker: entry.speaker,
        text: entry.text,
        spoken: entry.speaker === "me" && (entry.kind === "speak" ? entry.said === true : entry.source === "stt") ? true : undefined,
        heard: entry.heard?.ja,
        replyJa: entry.kind === "speak" ? undefined : entry.reply?.ja,
      }))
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

  /** An explicit ask for a suggested reply, whatever the switch says. */
  regenerate(id: string): void {
    this.blocked = undefined
    this.patchLocal(id, { replyError: undefined })
    this.enqueue(id, "reply")
  }

  /** The switches as far as the cloud model is concerned. */
  private modelContext(): ConversationContext {
    const context = this.deps.context()
    return context.localTranslation ? { ...context, translateByModel: false } : context
  }

  private translateLocally(id: string): void {
    const context = this.deps.context()
    const entry = this.entries.find((candidate) => candidate.id === id)
    if (!context.localTranslation || !entry || entry.translation || !modelTranslates(context, this.fromRecogniser(id))) return
    const epoch = this.epoch
    const startedAt = this.now()
    const current = () => epoch === this.epoch
    this.localPending[id] = true
    this.publish()
    const sentence = { text: entry.text, context: context.topic.trim() || undefined, conversation: epoch }
    const translated = this.deps.translateLocal?.(sentence, (zh) => {
      if (current()) this.patchLocal(id, { zh })
    }) ?? Promise.reject(new Error("本地翻译没有启动"))
    void translated.then(
      (zh) => {
        if (!current()) return
        const zhMs = this.now() - startedAt
        delete this.localPending[id]
        this.patchLocal(id, { zh, zhMs })
        this.deps.sendEntry({ id, zh, zhMs })
      },
      (error: Error) => {
        if (!current()) return
        delete this.localPending[id]
        this.patchLocal(id, { zh: undefined, zhError: error.message })
      },
    )
  }

  private requestAutomatically(id: string, immediate = false): void {
    this.translateLocally(id)
    if (this.blocked) return
    const context = this.modelContext()
    const mode = automaticMode(context, this.fromRecogniser(id))
    if (!mode) return
    if (mode === "reply" && !immediate && context.replyPauseMs > 0) this.awaitPause(id)
    else this.enqueue(id, mode)
  }

  /** A speaker who goes on after a sentence final is not done yet, so a reply asked for per sentence would answer half of what they said. */
  private awaitPause(id: string): void {
    const superseded = this.awaiting.at(-1)
    if (superseded) this.translateOnly(superseded)
    this.awaiting.push(id)
    this.startPauseTimer()
  }

  private resumePause(): void {
    if (this.awaiting.length) this.startPauseTimer()
  }

  /** A sentence of the other party's still being recognised means they have not been quiet yet. */
  private hearingOther(): boolean {
    return this.entries.some((entry) => entry.speaker === "other" && this.recognizing[entry.id] && !this.recognizing[entry.id].error)
  }

  private startPauseTimer(): void {
    this.stopPauseTimer()
    if (this.hearingOther()) return
    const set = this.deps.setTimer ?? ((run, ms) => setTimeout(run, ms))
    this.pauseTimer = set(() => this.firePause(), this.deps.context().replyPauseMs)
  }

  private stopPauseTimer(): void {
    if (this.pauseTimer === undefined) return
    const clear = this.deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
    clear(this.pauseTimer)
    this.pauseTimer = undefined
  }

  private firePause(): void {
    this.pauseTimer = undefined
    const lines = this.awaiting
    this.awaiting = []
    const id = lines.at(-1)
    if (id === undefined || this.blocked) return this.publish()
    const mode = automaticMode(this.modelContext(), this.fromRecogniser(id))
    if (!mode) return this.publish()
    this.enqueue(id, mode, lines.slice(0, -1))
  }

  /** The user spoke: the reply being waited for is moot, but the line still needs its Chinese. */
  private cancelPause(): void {
    if (!this.awaiting.length) return
    this.stopPauseTimer()
    const last = this.awaiting.at(-1)!
    this.awaiting = []
    this.translateOnly(last)
    this.publish()
  }

  /** A line that will not get a reply of its own, so the model's Chinese is all it can still get. */
  private translateOnly(id: string): void {
    const entry = this.entries.find((candidate) => candidate.id === id)
    if (!entry || entry.translation || entry.zh) return
    if (modelTranslates(this.modelContext(), this.fromRecogniser(id))) this.enqueue(id, "translate")
  }

  private fromRecogniser(id: string): boolean {
    return this.entries.find((entry) => entry.id === id)?.source === "stt"
  }

  private enqueue(id: string, mode: ReplyMode, earlier?: string[]): void {
    if (this.pending[id] !== undefined || this.waiting.includes(id)) return
    if (earlier?.length) this.earlierIds[id] = earlier
    this.pending[id] = this.now()
    this.modes[id] = mode
    this.translating[id] = mode === "translate" || modelTranslates(this.modelContext(), this.fromRecogniser(id))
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

  private inputFor(id: string, mode: ReplyMode): ReplyInput | undefined {
    const index = this.entries.findIndex((entry) => entry.id === id)
    if (index < 0) return undefined
    const entry = this.entries[index]
    const { topic, keyterms, opening, difficulty } = this.deps.context()
    const earlier = mode === "reply" ? this.earlierTexts(id) : undefined
    const turns = this.turnsOf(this.entries.slice(0, index))
    return {
      topic,
      keyterms,
      opening: turns.some((turn) => turn.speaker === "me") ? undefined : opening,
      turns,
      difficulty,
      target: entry.speaker === "me" ? { kind: "intent", text: entry.text } : { kind: "other", text: entry.text, zh: mode === "reply" ? entry.translation : undefined, skipZh: mode === "reply" && !this.translating[id] ? true : undefined, earlier },
    }
  }

  private earlierTexts(id: string): string[] | undefined {
    const texts = (this.earlierIds[id] ?? []).flatMap((earlierId) => this.entries.find((entry) => entry.id === earlierId)?.text ?? [])
    return texts.length ? texts : undefined
  }

  private async call(id: string): Promise<void> {
    const mode = this.modes[id] ?? "reply"
    const input = this.inputFor(id, mode)
    const startedAt = this.pending[id] ?? this.now()
    const epoch = this.epoch
    try {
      if (!input) return
      const { result } = await this.deps.requestReply(input, mode)
      if (epoch !== this.epoch) return
      const elapsedMs = this.now() - startedAt
      const entry = this.entries.find((candidate) => candidate.id === id)
      const zh = entry?.speaker === "me" || entry?.translation || this.deps.context().localTranslation ? undefined : result.their_zh || undefined
      const patch: Partial<TranscriptEntry> =
        mode === "translate" ? { zh, zhMs: elapsedMs, replyError: undefined } : { reply: result.reply, replyMs: elapsedMs, ...(zh ? { zh } : {}), heard: result.heard, replyError: undefined }
      this.patchLocal(id, patch)
      this.deps.sendEntry({
        id,
        ...(patch.reply ? { reply: patch.reply, replyMs: elapsedMs } : {}),
        ...(mode === "translate" ? { zhMs: elapsedMs } : {}),
        ...(patch.zh ? { zh: patch.zh } : {}),
        ...(patch.heard ? { heard: patch.heard } : {}),
      })
    } catch (error) {
      if (epoch !== this.epoch) return
      const failure = error instanceof ReplyFailure ? error : new ReplyFailure("failed", error instanceof Error ? error.message : String(error))
      if (failure.blocked) {
        this.blocked = { code: failure.code, message: failure.message }
        this.patchLocal(id, { replyError: undefined })
        this.waiting.length = 0
        for (const key of Object.keys(this.pending)) {
          if (key === id) continue
          delete this.pending[key]
          delete this.modes[key]
          delete this.translating[key]
          delete this.earlierIds[key]
        }
      } else {
        this.patchLocal(id, { replyError: failure.message })
        this.deps.sendEntry({ id, replyError: failure.message })
      }
    } finally {
      if (epoch === this.epoch) {
        delete this.pending[id]
        delete this.modes[id]
        delete this.translating[id]
        delete this.earlierIds[id]
        this.publish()
      }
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
    if (entry.reply || snapshot.pendingMode[entry.id] === "reply" || entry.replyError) return entry
  }
  return undefined
}

/** The user has spoken since this entry, so the reply suggested for it is probably already used or overtaken. */
export function isReplyStale(snapshot: ConversationSnapshot, entry: TranscriptEntry): boolean {
  const index = snapshot.entries.findIndex((candidate) => candidate.id === entry.id)
  if (index < 0) return false
  return snapshot.entries.slice(index + 1).some((later) => later.speaker === "me" && (later.source === "stt" || later.said === true))
}
