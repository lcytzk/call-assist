import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"
import { Loader2, RefreshCw, TriangleAlert } from "lucide-react"
import { useEffect, useState } from "react"
import { RubyLine } from "@/components/reading-line"
import { type Conversation, type ConversationSnapshot, currentReplyEntry, isReplyStale } from "@/lib/conversation"
import { formatSeconds } from "@/lib/format"

const RESCUE_CARDS = [
  {
    kana: "すみません、もう いちど おねがいします。",
    zh: "不好意思，请再说一遍。",
  },
  { kana: "しょうしょう おまち ください。", zh: "请稍等。" },
  { kana: "ゆっくり はなして いただけますか。", zh: "可以请您说慢一点吗？" },
  { kana: "わかりました、ありがとう ございます。", zh: "明白了，谢谢。" },
]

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
  /** Take the whole height of the column (the pinned view) instead of only what the reply needs. */
  fill?: boolean
  className?: string
}

export function ReplyPanel({ snapshot, conversation, suggestReply, fill, className }: ReplyPanelProps) {
  const newest = snapshot.entries.at(-1)
  const current = currentReplyEntry(snapshot)
  const entry = suggestReply || current?.id === newest?.id ? current : undefined
  const startedAt = entry && snapshot.pendingMode[entry.id] === "reply" ? snapshot.pending[entry.id] : undefined
  const latest = snapshot.entries.findLast((candidate) => candidate.speaker === "other")
  const latestBusy = latest ? snapshot.pending[latest.id] !== undefined : false
  const elapsed = useElapsed(startedAt)
  const [rescue, setRescue] = useState<number>()
  const reply = entry?.reply
  const rescueCard = rescue === undefined ? undefined : RESCUE_CARDS[rescue]
  const retry = () => entry && conversation.regenerate(entry.id)
  const stale = entry ? isReplyStale(snapshot, entry) : false

  return (
    <section
      aria-label="建议回复"
      className={cn(
        "flex min-h-0 flex-col gap-1 rounded-xl border bg-card p-2 shadow-sm lg:gap-1.5 lg:p-3",
        fill ? "flex-1" : "max-h-[40svh] shrink-0 lg:max-h-[55dvh]",
        className,
      )}
    >
      <div className={cn("flex min-h-0 min-w-0 flex-auto flex-col gap-1 overflow-y-auto transition-opacity lg:gap-1.5", stale && !rescueCard && "opacity-60")}>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <h3 className="shrink-0 text-sm font-medium whitespace-nowrap text-foreground">建议回复</h3>
          {stale && !rescueCard && <Badge variant="outline">你已回复</Badge>}
          {snapshot.awaitingPauseFor && !rescueCard && (
            <span role="status" className="text-xs whitespace-nowrap">
              等对方说完…
            </span>
          )}
          {rescueCard ? (
            <Button variant="ghost" size="xs" onClick={() => setRescue(undefined)}>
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
          {!rescueCard && entry?.replyMs !== undefined && <span className="whitespace-nowrap tabular-nums">回复 {formatSeconds(entry.replyMs)}</span>}
          {!rescueCard && reply?.model && <span className="hidden sm:inline">{reply.model}</span>}
        </div>

        {rescueCard ? (
          <>
            <p className="text-2xl leading-snug font-semibold break-words lg:text-4xl" lang="ja">
              {rescueCard.kana}
            </p>
            <p className="text-base text-muted-foreground">{rescueCard.zh}</p>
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
            onClick={() => setRescue(rescue === index ? undefined : index)}
            className={cn(
              "flex min-h-9 shrink-0 flex-col justify-center rounded-lg border px-2.5 py-0.5 text-left whitespace-nowrap transition-colors hover:bg-muted lg:w-auto lg:py-1.5 lg:whitespace-normal",
              rescue === index && "border-primary bg-primary/5",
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
