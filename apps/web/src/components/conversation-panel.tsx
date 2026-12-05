import type { TranscriptEntry } from "@api/types"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"
import { ArrowDown, CornerDownLeft, Pin, RotateCcw, TriangleAlert } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { HeardLine } from "@/components/heard-line"
import { RubyLine } from "@/components/reading-line"
import { ChannelStatus, type MicView } from "@/components/channel-status"
import { useDocked } from "@/hooks/use-docked"
import type { Conversation, ConversationSnapshot } from "@/lib/conversation"
import { formatEntryTime, formatSeconds } from "@/lib/format"
import { SPEAKER_STYLE } from "@/lib/speaker-style"

const INPUT_CLASS =
  "h-8 min-w-0 flex-1 rounded-lg border bg-background px-2.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"

function latencyTone(ms: number): string | undefined {
  if (ms >= 4000) return "font-medium text-destructive"
  if (ms >= 2000) return "font-medium text-amber-600 dark:text-amber-400"
  return undefined
}

function Metrics({ entry, prefix }: { entry: TranscriptEntry; prefix?: string }) {
  const items: { label: string; ms: number }[] = []
  if (entry.firstPartialMs !== undefined) items.push({ label: "出字", ms: entry.firstPartialMs })
  if (entry.finalMs !== undefined) items.push({ label: "定稿", ms: entry.finalMs })
  if (entry.zhMs !== undefined) items.push({ label: "翻译", ms: entry.zhMs })
  if (entry.replyMs !== undefined) items.push({ label: "回复", ms: entry.replyMs })
  if (!items.length) return null
  return (
    <span className="tabular-nums">
      {prefix}
      {items.map((item, index) => (
        <span key={item.label} className={latencyTone(item.ms)}>
          {index > 0 ? " · " : ""}
          {item.label} {formatSeconds(item.ms)}
        </span>
      ))}
    </span>
  )
}

function ChineseSlot({ entry, pending, featured }: { entry: TranscriptEntry; pending: boolean; featured: boolean }) {
  const zh = entry.zh ?? entry.translation
  return (
    <div className={cn("border-l-2 pl-2", featured ? "text-lg lg:text-xl" : "text-sm", zh ? "border-primary/40" : "border-dashed border-border")}>
      {zh ? (
        <span>
          {zh}
          {!entry.zh && entry.translation && <span className="ml-1.5 text-xs text-muted-foreground">同传</span>}
        </span>
      ) : pending ? (
        <span className="text-muted-foreground">翻译中…</span>
      ) : entry.zhError ? (
        <span className="text-xs break-words text-destructive">翻译失败：{entry.zhError}</span>
      ) : (
        <span className="text-muted-foreground/60">中文</span>
      )}
    </div>
  )
}

const BUBBLE = "flex min-w-0 max-w-[80%] flex-col gap-1 rounded-2xl border px-3 py-2 lg:max-w-[70%]"

function BubbleHeader({ entry, name, tone, children }: { entry: TranscriptEntry; name: string; tone: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span className={cn("font-medium", tone)}>{name}</span>
      <span className="tabular-nums">{formatEntryTime(entry)}</span>
      {children}
      <span className="flex-1" />
      <Metrics entry={entry} />
    </div>
  )
}

function OtherEntry({ entry, pending, featured }: { entry: TranscriptEntry; pending: boolean; featured: boolean }) {
  return (
    <li className="flex justify-start py-1.5">
      <div className={cn(BUBBLE, "rounded-tl-sm", SPEAKER_STYLE.other.bubble)}>
        <BubbleHeader entry={entry} name="对方" tone={SPEAKER_STYLE.other.label}>
          {entry.source === "manual" && <Badge variant="secondary">手动</Badge>}
        </BubbleHeader>
        <p className={cn("leading-relaxed break-words", featured ? "text-xl font-semibold lg:text-2xl" : "text-base font-medium")} lang="ja">
          {entry.text}
        </p>
        <ChineseSlot entry={entry} pending={pending} featured={featured} />
        <HeardLine heard={entry.heard} />
        {entry.replyError && <p className="text-xs break-words text-destructive">模型调用失败：{entry.replyError}</p>}
      </div>
    </li>
  )
}

function SpokenEntry({ entry }: { entry: TranscriptEntry }) {
  const translation = entry.zh ?? entry.translation
  return (
    <li className="flex justify-end py-1.5">
      <div className={cn(BUBBLE, "rounded-tr-sm", SPEAKER_STYLE.me.bubble)}>
        <BubbleHeader entry={entry} name="我" tone={SPEAKER_STYLE.me.label} />
        <p className="text-base leading-relaxed font-medium break-words" lang="ja">
          {entry.text}
        </p>
        {translation && <p className="text-xs break-words text-muted-foreground">{translation}</p>}
      </div>
    </li>
  )
}

function SpeakEntry({ entry }: { entry: TranscriptEntry }) {
  return (
    <li className="flex justify-end py-1.5">
      <div className={cn(BUBBLE, "rounded-tr-sm", SPEAKER_STYLE.me.bubble, !entry.said && "border-dashed")}>
        <BubbleHeader entry={entry} name="我（代说）" tone={SPEAKER_STYLE.me.label}>
          <Badge variant={entry.said ? "secondary" : "outline"}>{entry.said ? "已念" : "未念"}</Badge>
        </BubbleHeader>
        <p className="text-base leading-relaxed font-medium break-words" lang="ja">
          {entry.text}
        </p>
        {entry.zh && <p className="text-xs break-words text-muted-foreground">{entry.zh}</p>}
        {entry.fromZh && <p className="text-xs break-words text-muted-foreground/70">你说：{entry.fromZh}</p>}
      </div>
    </li>
  )
}

function ChineseSpokenEntry({ entry }: { entry: TranscriptEntry }) {
  return (
    <li className="flex justify-end py-1">
      <div className={cn(BUBBLE, "rounded-tr-sm border-dashed", SPEAKER_STYLE.me.bubble)}>
        <BubbleHeader entry={entry} name="我（中文）" tone={SPEAKER_STYLE.me.label} />
        <p className="text-sm break-words">{entry.text}</p>
      </div>
    </li>
  )
}

function IntentEntry({ entry }: { entry: TranscriptEntry }) {
  return (
    <li className="flex justify-end py-1.5">
      <div className={cn(BUBBLE, "rounded-tr-sm border-dashed bg-transparent", "border-sky-500/40")}>
        <BubbleHeader entry={entry} name="我想说" tone={SPEAKER_STYLE.me.label} />
        <p className="text-sm break-words">{entry.text}</p>
        {entry.reply && <RubyLine reading={entry.reply.reading} className="text-xs text-muted-foreground" />}
        {entry.replyError && <p className="text-xs break-words text-destructive">模型调用失败：{entry.replyError}</p>}
      </div>
    </li>
  )
}

function RecognizingEntry({ entry, error }: { entry: TranscriptEntry; error?: string }) {
  const mine = entry.speaker === "me"
  return (
    <li className={cn("flex py-1.5", mine ? "justify-end" : "justify-start")} aria-live="polite">
      <div className={cn(BUBBLE, "border-dashed", mine ? "rounded-tr-sm border-sky-500/40 bg-sky-500/5" : "rounded-tl-sm border-foreground/25")}>
        <BubbleHeader entry={entry} name={mine ? "我" : "对方"} tone={SPEAKER_STYLE[entry.speaker].label} />
        {error ? (
          <p className="text-xs break-words text-destructive">识别失败：{error}</p>
        ) : (
          <p className="text-sm text-muted-foreground italic">
            识别中…
            <Dots />
          </p>
        )}
      </div>
    </li>
  )
}

function MineEntry({ entry }: { entry: TranscriptEntry }) {
  if (entry.kind === "speak") return <SpeakEntry entry={entry} />
  if (entry.lang === "zh") return <ChineseSpokenEntry entry={entry} />
  return entry.source === "stt" ? <SpokenEntry entry={entry} /> : <IntentEntry entry={entry} />
}

function Dots() {
  return (
    <span className="ml-1 inline-flex gap-0.5 align-middle" aria-hidden>
      {[0, 150, 300].map((delay) => (
        <span key={delay} className="size-1 animate-pulse rounded-full bg-current" style={{ animationDelay: `${delay}ms` }} />
      ))}
    </span>
  )
}

function GhostBubble({ side, text }: { side: "other" | "me"; text: string }) {
  const mine = side === "me"
  return (
    <li className={cn("flex py-1.5", mine ? "justify-end" : "justify-start")} aria-live="polite">
      <div className={cn(BUBBLE, "border-dashed text-lg text-muted-foreground italic", mine ? "rounded-tr-sm border-sky-500/40 bg-sky-500/5" : "rounded-tl-sm bg-muted/30")}>
        <span lang="ja">
          {text}
          <Dots />
        </span>
      </div>
    </li>
  )
}

const CONFIRM_MS = 3000

/** Starting over cannot be undone, so the first click only arms the button for a moment. */
function RestartButton({ disabled, onConfirm }: { disabled: boolean; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [armed])
  useEffect(() => {
    if (disabled) setArmed(false)
  }, [disabled])
  if (armed) {
    return (
      <Button
        variant="destructive"
        size="sm"
        onClick={() => {
          setArmed(false)
          onConfirm()
        }}
      >
        确认重新开始
      </Button>
    )
  }
  return (
    <Button variant="ghost" size="icon-sm" aria-label="重新开始对话" title="重新开始对话：清空已有的对话，下一句按新电话的第一句处理" disabled={disabled} onClick={() => setArmed(true)}>
      <RotateCcw aria-hidden />
    </Button>
  )
}

interface Props {
  snapshot: ConversationSnapshot
  conversation: Conversation
  /** Recognition is off: the other side's lines are typed in as a test aid. */
  manualInput: boolean
  /** The user's own microphone: switched on, its state and level. */
  mic: MicView
  /** A call is being recorded: the conversation cannot be started over meanwhile. */
  recording: boolean
  /** On a narrow screen the suggested reply sits between the transcript and the input; on a wide one it has its own column. */
  dockedReply?: ReactNode
  /** Shown while the conversation is not pinned; the pinned view has its own bar with the unpin button. */
  onPin?: () => void
  /** Unsent text lives with the owner so it survives the panel being rebuilt (pinning, resetting the layout). */
  drafts: Drafts
  /** With 代我说日语 on, the typed box can also have Chinese said in Japanese. */
  speakInput?: { mode: "reply" | "speak"; onModeChange: (mode: "reply" | "speak") => void; onSubmit: (text: string) => void }
  className?: string
}

export interface Drafts {
  other: string
  mine: string
  onOtherChange: (text: string) => void
  onMineChange: (text: string) => void
}

const AT_BOTTOM_PX = 24

export function ConversationPanel({ snapshot, conversation, manualInput, mic, recording, dockedReply, onPin, drafts, speakInput, className }: Props) {
  const docked = useDocked()
  const listRef = useRef<HTMLUListElement>(null)
  const stickToBottom = useRef(true)
  const [awayFromLatest, setAwayFromLatest] = useState(false)
  const { other: otherText, mine: mineText, onOtherChange: setOtherText, onMineChange: setMineText } = drafts
  const mineRef = useRef<HTMLInputElement>(null)
  const latestOtherId = snapshot.entries.findLast((entry) => entry.speaker === "other")?.id
  const latestTimed = snapshot.entries.findLast(
    (entry) => entry.source === "stt" && (entry.firstPartialMs !== undefined || entry.finalMs !== undefined || entry.zhMs !== undefined),
  )

  useEffect(() => {
    const list = listRef.current
    if (list && stickToBottom.current) list.scrollTop = list.scrollHeight
  }, [snapshot.entries, snapshot.partial, snapshot.partialMe])

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) list.scrollTop = list.scrollHeight
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey) {
        event.preventDefault()
        mineRef.current?.focus()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const jumpToLatest = () => {
    const list = listRef.current
    if (!list) return
    stickToBottom.current = true
    setAwayFromLatest(false)
    list.scrollTo({ top: list.scrollHeight, behavior: "smooth" })
  }
  const submitOther = () => {
    void conversation.addManual(otherText)
    setOtherText("")
  }
  const saying = speakInput?.mode === "speak"
  const submitMine = () => {
    if (saying) speakInput.onSubmit(mineText)
    else conversation.submitIntent(mineText)
    setMineText("")
  }

  return (
    <section className={cn("flex min-h-0 min-w-0 flex-col gap-2", docked ? "h-full" : "rounded-xl border bg-card p-2.5", className)} aria-label="对话">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {!docked && <h2 className="text-sm font-medium">对话</h2>}
        <ChannelStatus other={snapshot.stt} me={snapshot.sttMe} mic={mic} />
        {snapshot.stt.state === "unconfigured" && snapshot.stt.message && <span className="text-xs text-muted-foreground">{snapshot.stt.message}</span>}
        <span className="flex-1" />
        {latestTimed && (
          <span className="text-xs text-muted-foreground">
            <Metrics entry={latestTimed} prefix="最近 " />
          </span>
        )}
        <RestartButton disabled={recording || (snapshot.entries.length === 0 && !snapshot.partial && !snapshot.partialMe)} onConfirm={() => conversation.reset()} />
        {onPin && (
          <Button variant="ghost" size="icon-sm" aria-label="固定对话" title="固定对话：整个屏幕只留对话" onClick={onPin}>
            <Pin aria-hidden />
          </Button>
        )}
        {[
          { who: "对方", error: snapshot.stt.error },
          { who: "我", error: snapshot.sttMe.error },
        ].map(
          ({ who, error }) =>
            error && (
              <p key={who} role="alert" className="flex w-full items-start gap-1.5 text-xs break-words text-destructive">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {who}：{error}
              </p>
            ),
        )}
      </div>

      <div className="relative min-h-24 flex-1">
        <ul
          ref={listRef}
          onScroll={(event) => {
            const list = event.currentTarget
            const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < AT_BOTTOM_PX
            stickToBottom.current = atBottom
            setAwayFromLatest(!atBottom)
          }}
          className="absolute inset-0 overflow-y-auto rounded-lg border bg-background/50 px-2 sm:px-2.5"
        >
          {snapshot.entries.length === 0 && !snapshot.partial && !snapshot.partialMe ? (
            <li className="py-3 text-sm text-muted-foreground">
              {manualInput ? "识别已关：在下面输入对方说的日语，每句下面是假名和中文。" : "对话会一句一句出现在这里：对方在左，你在右，对方每句下面是假名和中文。"}
            </li>
          ) : (
            snapshot.entries.map((entry) =>
              snapshot.recognizing[entry.id] ? (
                <RecognizingEntry key={entry.id} entry={entry} error={snapshot.recognizing[entry.id].error} />
              ) : entry.speaker === "me" ? (
                <MineEntry key={entry.id} entry={entry} />
              ) : (
                <OtherEntry
                  key={entry.id}
                  entry={entry}
                  featured={entry.id === latestOtherId}
                  pending={snapshot.localPending[entry.id] || (snapshot.pending[entry.id] !== undefined && snapshot.translating[entry.id])}
                />
              ),
            )
          )}
          {snapshot.partial && <GhostBubble side="other" text={snapshot.partial} />}
          {snapshot.partialMe && <GhostBubble side="me" text={snapshot.partialMe} />}
        </ul>
        {awayFromLatest && (
          <Button variant="secondary" size="sm" className="absolute right-3 bottom-3 shadow-md" onClick={jumpToLatest}>
            <ArrowDown data-icon="inline-start" aria-hidden />
            回到最新
          </Button>
        )}
      </div>

      {dockedReply}

      {manualInput && (
        <form
          className="flex shrink-0 items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            submitOther()
          }}
        >
          <input
            value={otherText}
            onChange={(event) => setOtherText(event.target.value)}
            placeholder="输入对方说的日语"
            aria-label="输入对方说的日语"
            lang="ja"
            className={INPUT_CLASS}
          />
          <Button type="submit" variant="outline" size="icon" aria-label="添加这句" disabled={!otherText.trim()}>
            <CornerDownLeft aria-hidden />
          </Button>
        </form>
      )}

      <form
        className="flex shrink-0 items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          submitMine()
        }}
      >
        {speakInput && (
          <div role="radiogroup" aria-label="输入的用途" className="flex h-8 shrink-0 rounded-lg bg-muted p-0.5 text-xs">
            {(
              [
                ["reply", "生成回复", "中文关键词补全成意思，给出建议回复"],
                ["speak", "代我说", "中文翻成日语，按开关念给对方听"],
              ] as const
            ).map(([value, label, title]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={speakInput.mode === value}
                title={title}
                onClick={() => speakInput.onModeChange(value)}
                className={cn("rounded-md px-2 whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring", speakInput.mode === value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <input
          ref={mineRef}
          value={mineText}
          onChange={(event) => setMineText(event.target.value)}
          placeholder={saying ? "用中文说你想说的话…（回车翻成日语）" : "我想说…（按 / 聚焦，回车生成）"}
          aria-label={saying ? "代我说" : "我想说"}
          className={INPUT_CLASS}
        />
        <Button type="submit" variant="outline" size="icon" aria-label={saying ? "翻译并代说" : "生成回复"} disabled={!mineText.trim()}>
          <CornerDownLeft aria-hidden />
        </Button>
      </form>
    </section>
  )
}
