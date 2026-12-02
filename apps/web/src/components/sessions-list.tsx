import type { SessionSummary, TranscriptEntry } from "@api/types"
import { Button } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"
import { ChevronDown, ChevronUp, Download, Trash2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { HeardLine } from "@/components/heard-line"
import { RubyLine } from "@/components/reading-line"
import { formatClock, formatDuration, formatSeconds, formatSessionTime } from "@/lib/format"
import { SPEAKER_STYLE } from "@/lib/speaker-style"
import { sourceLabel } from "@/lib/sources"

interface Props {
  sessions: SessionSummary[]
  error?: string
  onDelete(id: string): Promise<void>
}

function trimNote(session: SessionSummary): string | undefined {
  const { trim } = session
  if (!trim) return undefined
  const head = trim.startSec
  const tail = trim.originalDurationSec - trim.endSec
  if (head < 0.05 && tail < 0.05) return undefined
  return `已去掉开头 ${head.toFixed(1)} 秒、结尾 ${tail.toFixed(1)} 秒的无声部分`
}

function TranscriptView({ session, onSeek }: { session: SessionSummary; onSeek(seconds: number): void }) {
  const [entries, setEntries] = useState<TranscriptEntry[]>()
  const [error, setError] = useState<string>()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open || entries) return
    fetch(`/api/sessions/${session.id}/transcript`)
      .then((response) => (response.ok ? (response.json() as Promise<TranscriptEntry[]>) : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then(setEntries)
      .catch((caught: Error) => setError(caught.message))
  }, [open, entries, session.id])

  const seek = (entry: TranscriptEntry) => {
    if (entry.timing === "manual") return
    onSeek(Math.max(0, entry.startMs / 1000 - 0.3))
  }

  return (
    <details className="mt-1.5 text-sm" onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-xs text-muted-foreground">
        文字记录（{session.transcript?.count}）{session.provider ? ` · ${session.provider}` : ""}
      </summary>
      {error && <p className="text-xs text-destructive">读不到文字记录：{error}</p>}
      <ul className="mt-1 flex max-h-96 flex-col gap-1.5 overflow-y-auto">
        {entries?.map((entry) => (
          <li
            key={entry.id}
            className={cn(
              "w-fit max-w-[88%] rounded-xl border px-2.5 py-1.5",
              entry.speaker === "me" ? cn("ml-auto", SPEAKER_STYLE.me.bubble) : cn("mr-auto", SPEAKER_STYLE.other.bubble),
            )}
          >
            <button
              type="button"
              onClick={() => seek(entry)}
              disabled={entry.timing === "manual"}
              className="flex w-full flex-col gap-0.5 text-left enabled:hover:bg-muted/50 disabled:cursor-default"
            >
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="tabular-nums">{entry.timing === "manual" ? "手动" : formatClock(entry.startMs)}</span>
                <span className={cn("font-medium", entry.speaker === "me" ? SPEAKER_STYLE.me.label : SPEAKER_STYLE.other.label)}>
                  {entry.speaker === "other" ? "对方" : entry.source === "stt" ? "我" : entry.kind === "note" ? "说明" : "我想说"}
                </span>
                <span className="flex-1" />
                {[
                  entry.firstPartialMs !== undefined && `出字 ${formatSeconds(entry.firstPartialMs)}`,
                  entry.finalMs !== undefined && `定稿 ${formatSeconds(entry.finalMs)}`,
                  entry.zhMs !== undefined && `翻译 ${formatSeconds(entry.zhMs)}`,
                  entry.replyMs !== undefined && `回复 ${formatSeconds(entry.replyMs)}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span lang={entry.speaker === "me" && entry.source !== "stt" ? "zh" : "ja"}>{entry.text}</span>
            </button>
            {(entry.zh ?? entry.translation) && <p className="border-l-2 pl-2 text-sm">{entry.zh ?? entry.translation}</p>}
            <HeardLine heard={entry.heard} />
            {entry.reply && (
              <div className="mt-0.5 rounded-md bg-primary/5 px-2 py-1">
                {entry.reply.intent && <p className="text-xs text-primary">{entry.reply.intent}</p>}
                <RubyLine reading={entry.reply.reading} className="text-lg font-medium" />
                <p className="text-xs text-muted-foreground">{entry.reply.zh}</p>
              </div>
            )}
            {entry.replyError && <p className="text-xs text-destructive">回复失败：{entry.replyError}</p>}
          </li>
        ))}
      </ul>
    </details>
  )
}

function Row({ session, onDelete }: { session: SessionSummary; onDelete(id: string): Promise<void> }) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const busy = session.recording || session.processing
  const note = trimNote(session)
  const audioUrl = `/api/sessions/${session.id}/audio`
  const audioRef = useRef<HTMLAudioElement>(null)
  const seekAudio = (seconds: number) => {
    const player = audioRef.current
    if (!player) return
    player.currentTime = seconds
    void player.play().catch(() => {})
  }

  const confirmDelete = async () => {
    setDeleting(true)
    await onDelete(session.id)
    setDeleting(false)
    setConfirming(false)
  }

  return (
    <li className="rounded-lg border px-2.5 py-1.5">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center">
        <div className="flex shrink-0 flex-col text-xs sm:w-72">
          <span className="tabular-nums">
            <span className="font-medium">
              {formatSessionTime(session.startedAt)} · {formatDuration(session.durationSec)}
            </span>
            <span className="text-muted-foreground">
              {" · "}
              {sourceLabel(session.source)}
              {session.reconnects > 0 && ` · 重连 ${session.reconnects} 次`}
              {session.recording && " · 录音中"}
              {session.processing && !session.recording && " · 整理中"}
              {session.speech === false && " · 无声音"}
            </span>
          </span>
          {note && <span className="text-muted-foreground">{note}</span>}
          {session.error && <span className="text-destructive">{session.error}</span>}
          {session.topic && (
            <span className="line-clamp-2 text-muted-foreground" title={session.topic}>
              主题：{session.topic}
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {busy ? (
            <div className="min-w-0 flex-1 text-xs text-muted-foreground">结束后可以播放。</div>
          ) : (
            <audio ref={audioRef} controls preload="none" src={audioUrl} className="h-8 min-w-0 flex-1" />
          )}
          {confirming ? (
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="text-xs">删除这段录音？</span>
              <Button variant="destructive" size="sm" onClick={() => void confirmDelete()} disabled={deleting}>
                删除
              </Button>
              <Button variant="outline" size="sm" onClick={() => setConfirming(false)} disabled={deleting}>
                取消
              </Button>
            </div>
          ) : (
            <div className="flex shrink-0 items-center">
              <Button
                variant="ghost"
                size="icon"
                nativeButton={false}
                render={<a href={`${audioUrl}?download=1`} download={`call-assist-${session.id}.wav`} />}
                aria-label="下载 WAV"
                disabled={busy}
              >
                <Download aria-hidden />
              </Button>
              <Button variant="ghost" size="icon" onClick={() => setConfirming(true)} disabled={busy} aria-label="删除录音">
                <Trash2 aria-hidden />
              </Button>
            </div>
          )}
        </div>
      </div>
      {session.transcript && session.transcript.count > 0 && !busy && <TranscriptView session={session} onSeek={seekAudio} />}
    </li>
  )
}

const RECENT_VISIBLE = 3

export function SessionsList({ sessions, error, onDelete }: Props) {
  const [showOlder, setShowOlder] = useState(false)
  const older = sessions.length - RECENT_VISIBLE
  const visible = showOlder ? sessions : sessions.slice(0, RECENT_VISIBLE)
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-sm font-medium">录音</h2>
      {error && <p className="text-xs text-destructive">读不到录音列表：{error}</p>}
      {sessions.length === 0 ? (
        <p className="text-xs text-muted-foreground">每次「开始」到「停止」会自动存成一段录音（只含对方的声音，已去掉前后的无声部分）。</p>
      ) : (
        <>
          <ul className="flex flex-col gap-1">
            {visible.map((session) => (
              <Row key={session.id} session={session} onDelete={onDelete} />
            ))}
          </ul>
          {older > 0 && (
            <Button variant="ghost" className="self-start" aria-expanded={showOlder} onClick={() => setShowOlder((open) => !open)}>
              {showOlder ? "收起较早的录音" : `还有 ${older} 段录音`}
              {showOlder ? <ChevronUp data-icon="inline-end" aria-hidden /> : <ChevronDown data-icon="inline-end" aria-hidden />}
            </Button>
          )}
        </>
      )}
    </section>
  )
}
