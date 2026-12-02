import type { TranscriptEntry } from "@api/types"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"
import { ArrowDown, CornerDownLeft, Loader2, RefreshCw, TriangleAlert } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { HeardLine } from "@/components/heard-line"
import { RubyLine } from "@/components/reading-line"
import { ChannelStatus, type MicView } from "@/components/channel-status"
import { type Conversation, type ConversationSnapshot, currentReplyEntry, isReplyStale } from "@/lib/conversation"
import { formatEntryTime, formatSeconds } from "@/lib/format"
import { SPEAKER_STYLE } from "@/lib/speaker-style"

const RESCUE_CARDS = [
  {
    kana: "すみません、もう いちど おねがいします。",
    zh: "不好意思，请再说一遍。",
  },
  { kana: "しょうしょう おまち ください。", zh: "请稍等。" },
  { kana: "ゆっくり はなして いただけますか。", zh: "可以请您说慢一点吗？" },
  { kana: "わかりました、ありがとう ございます。", zh: "明白了，谢谢。" },
]

const SUGGESTION_PANEL_ID = "suggested-reply"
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
          {!entry.zh && entry.translation && <span className="ml-1.5 text-xs text-muted-foreground">{entry.provider === "qwen-livetranslate" ? "同传" : "识别服务翻译"}</span>}
        </span>
      ) : pending ? (
        <span className="text-muted-foreground">翻译中…</span>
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
  return (
    <li className="flex justify-end py-1.5" aria-live="polite">
      <div className={cn(BUBBLE, "rounded-tr-sm border-dashed border-sky-500/40 bg-sky-500/5")}>
        <BubbleHeader entry={entry} name="我" tone={SPEAKER_STYLE.me.label} />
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

function useElapsed(startedAt: number | undefined): number | undefined {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (startedAt === undefined) return
    const timer = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(timer)
  }, [startedAt])
  return startedAt === undefined ? undefined : Math.max(0, now - startedAt)
}

interface ReplyPanelProps {
  snapshot: ConversationSnapshot
  conversation: Conversation
  suggestReply: boolean
}

function ReplyPanel({ snapshot, conversation, suggestReply }: ReplyPanelProps) {
  const newest = snapshot.entries.at(-1)
  const current = currentReplyEntry(snapshot)
  const entry = suggestReply || current?.id === newest?.id ? current : undefined
  const startedAt = entry && snapshot.pendingMode[entry.id] === "reply" ? snapshot.pending[entry.id] : undefined
  const latest = snapshot.entries.findLast((candidate) => candidate.speaker === "other")
  const latestBusy = latest ? snapshot.pending[latest.id] !== undefined : false
  const elapsed = useElapsed(startedAt)
  const [pinned, setPinned] = useState<number>()
  const reply = entry?.reply
  const pinnedCard = pinned === undefined ? undefined : RESCUE_CARDS[pinned]
  const retry = () => entry && conversation.regenerate(entry.id)
  const stale = entry ? isReplyStale(snapshot, entry) : false

  return (
    <section
      id={SUGGESTION_PANEL_ID}
      aria-label="建议回复"
      className="flex max-h-[40svh] min-h-0 flex-auto flex-col gap-1 rounded-xl border bg-card p-2 shadow-sm lg:h-full lg:max-h-none lg:p-3"
    >
      <div className={cn("flex min-h-0 min-w-0 flex-auto flex-col gap-1 overflow-y-auto transition-opacity lg:gap-1.5", stale && !pinnedCard && "opacity-60")}>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <h3 className="shrink-0 text-sm font-medium whitespace-nowrap text-foreground">建议回复</h3>
          {stale && !pinnedCard && <Badge variant="outline">你已回复</Badge>}
          {snapshot.awaitingPauseFor && !pinnedCard && (
            <span role="status" className="text-xs whitespace-nowrap">
              等对方说完…
            </span>
          )}
          {pinnedCard ? (
            <Button variant="ghost" size="xs" onClick={() => setPinned(undefined)}>
              返回建议
            </Button>
          ) : (
            entry &&
            (suggestReply || reply) && (
              <Button variant="ghost" size="xs" onClick={retry} disabled={startedAt !== undefined}>
                <RefreshCw data-icon="inline-start" aria-hidden />
                重新生成
              </Button>
            )
          )}
          <span className="flex-1" />
          {!pinnedCard && entry?.replyMs !== undefined && <span className="whitespace-nowrap tabular-nums">回复 {formatSeconds(entry.replyMs)}</span>}
          {!pinnedCard && reply?.model && <span className="hidden sm:inline">{reply.model}</span>}
        </div>

        {pinnedCard ? (
          <>
            <p className="text-2xl leading-snug font-semibold break-words lg:text-4xl" lang="ja">
              {pinnedCard.kana}
            </p>
            <p className="text-base text-muted-foreground">{pinnedCard.zh}</p>
          </>
        ) : snapshot.blocked ? (
          <div role="status" className="flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{snapshot.blocked.message}</span>
          </div>
        ) : !suggestReply && !reply && startedAt === undefined ? (
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground" role="status">
            建议回复已关闭
            {latest && (
              <Button variant="ghost" size="xs" onClick={() => conversation.regenerate(latest.id)} disabled={latestBusy}>
                为最新一句生成
              </Button>
            )}
          </p>
        ) : startedAt !== undefined ? (
          <p className="flex items-center gap-2 text-base text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            生成中… {formatSeconds(elapsed ?? 0)}
          </p>
        ) : entry?.replyError ? (
          <p role="alert" className="text-sm break-words text-destructive">
            回复失败：{entry.replyError}
          </p>
        ) : reply ? (
          <>
            {reply.intent && <p className="text-sm text-primary">{reply.intent}</p>}
            <RubyLine reading={reply.reading} className="text-2xl font-semibold lg:text-4xl" />
            <p className="text-base">{reply.zh}</p>
            {reply.note && <p className="text-sm text-amber-700 dark:text-amber-400">{reply.note}</p>}
            {reply.long && (
              <p>
                <Badge variant="outline">偏长</Badge>
                <span className="ml-1.5 text-xs text-muted-foreground">这句比较长，可以分两次说</span>
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">对方说完一句后，建议的回复显示在这里。</p>
        )}
      </div>

      <div className="flex shrink-0 gap-1.5 overflow-x-auto lg:grid lg:grid-cols-2 lg:overflow-visible" aria-label="救场用语">
        {RESCUE_CARDS.map((card, index) => (
          <button
            key={card.kana}
            type="button"
            onClick={() => setPinned(pinned === index ? undefined : index)}
            className={cn(
              "flex min-h-9 shrink-0 flex-col justify-center rounded-lg border px-2.5 py-0.5 text-left whitespace-nowrap transition-colors hover:bg-muted lg:w-auto lg:py-1.5 lg:whitespace-normal",
              pinned === index && "border-primary bg-primary/5",
            )}
          >
            <span className="text-sm leading-tight font-medium" lang="ja">
              {card.kana}
            </span>
            <span className="text-[0.7rem] leading-tight text-muted-foreground lg:text-xs">{card.zh}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

interface Props {
  snapshot: ConversationSnapshot
  conversation: Conversation
  suggestReply: boolean
  /** Recognition is off: the other side's lines are typed in as a test aid. */
  manualInput: boolean
  /** The user's own microphone: switched on, its state and level. */
  mic: MicView
  /** The call's topic and key words, shown above the suggested reply (top of the section on a phone). */
  context: ReactNode
  /** The section has a fixed height (a call is on): on a phone the list keeps half of it and the reply panel takes the rest. */
  docked: boolean
  className?: string
}

const AT_BOTTOM_PX = 24

export function ConversationPanel({ snapshot, conversation, suggestReply, manualInput, mic, context, docked, className }: Props) {
  const listRef = useRef<HTMLUListElement>(null)
  const stickToBottom = useRef(true)
  const [awayFromLatest, setAwayFromLatest] = useState(false)
  const [otherText, setOtherText] = useState("")
  const [mineText, setMineText] = useState("")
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
  const submitMine = () => {
    conversation.submitIntent(mineText)
    setMineText("")
  }

  return (
    <section
      className={cn(
        "flex min-h-0 flex-col gap-2 rounded-xl border bg-card p-2.5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:grid-rows-[auto_auto_minmax(15rem,1fr)_auto] lg:gap-x-3",
        className,
      )}
      aria-label="对话"
    >
      <div className="flex flex-wrap items-center gap-2 lg:col-span-2 lg:row-start-1">
        <h2 className="text-sm font-medium">对话</h2>
        <ChannelStatus other={snapshot.stt} me={snapshot.sttMe} mic={mic} />
        {snapshot.stt.state === "unconfigured" && snapshot.stt.message && <span className="text-xs text-muted-foreground">{snapshot.stt.message}</span>}
        {latestTimed && (
          <span className="ml-auto text-xs text-muted-foreground">
            <Metrics entry={latestTimed} prefix="最近 " />
          </span>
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

      <div className="lg:col-start-2 lg:row-start-2 lg:max-h-[60svh] lg:overflow-y-auto">{context}</div>

      <div className={cn("relative lg:col-start-1 lg:row-start-2 lg:row-end-4 lg:min-h-0 lg:flex-none", docked ? "min-h-32 flex-[1_0_46%]" : "min-h-[40svh] flex-1")}>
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
                  pending={snapshot.pending[entry.id] !== undefined && snapshot.translating[entry.id]}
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
            最新
          </Button>
        )}
      </div>

      {manualInput && (
        <form
          className="flex items-center gap-1.5 lg:col-start-1 lg:row-start-4"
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

      <div className={cn("flex flex-col lg:col-start-2 lg:row-start-3 lg:min-h-0", docked ? "min-h-0" : "shrink-0")}>
        <ReplyPanel snapshot={snapshot} conversation={conversation} suggestReply={suggestReply} />
      </div>

      <form
        className="flex items-center gap-1.5 lg:col-start-2 lg:row-start-4"
        onSubmit={(event) => {
          event.preventDefault()
          submitMine()
        }}
      >
        <input
          ref={mineRef}
          value={mineText}
          onChange={(event) => setMineText(event.target.value)}
          placeholder="我想说…（按 / 聚焦，回车生成）"
          aria-label="我想说"
          className={INPUT_CLASS}
        />
        <Button type="submit" variant="outline" size="icon" aria-label="生成回复" disabled={!mineText.trim()}>
          <CornerDownLeft aria-hidden />
        </Button>
      </form>
    </section>
  )
}
