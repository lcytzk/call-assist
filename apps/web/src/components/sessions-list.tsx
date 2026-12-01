import type { SessionSummary } from "@api/types"
import { Button } from "@workspace/ui/components/button"
import { Download, Trash2 } from "lucide-react"
import { useState } from "react"
import { formatDuration, formatSessionTime } from "@/lib/format"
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

function Row({ session, onDelete }: { session: SessionSummary; onDelete(id: string): Promise<void> }) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const busy = session.recording || session.processing
  const note = trimNote(session)
  const audioUrl = `/api/sessions/${session.id}/audio`

  const confirmDelete = async () => {
    setDeleting(true)
    await onDelete(session.id)
    setDeleting(false)
    setConfirming(false)
  }

  return (
    <li className="flex flex-col gap-1.5 rounded-lg border px-3 py-2 sm:flex-row sm:items-center">
      <div className="flex shrink-0 flex-col text-xs sm:w-52">
        <span className="font-medium tabular-nums">
          {formatSessionTime(session.startedAt)} · {formatDuration(session.durationSec)}
        </span>
        <span className="text-muted-foreground">
          {sourceLabel(session.source)}
          {session.reconnects > 0 && ` · 重连 ${session.reconnects} 次`}
          {session.recording && " · 录音中"}
          {session.processing && !session.recording && " · 整理中"}
          {session.speech === false && " · 无声音"}
        </span>
        {note && <span className="text-muted-foreground">{note}</span>}
        {session.error && <span className="text-destructive">{session.error}</span>}
      </div>
      {busy ? (
        <div className="min-w-0 flex-1 text-xs text-muted-foreground">结束后可以播放。</div>
      ) : (
        <audio controls preload="none" src={audioUrl} className="h-8 w-full min-w-0 sm:flex-1" />
      )}
      {confirming ? (
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-xs">删除这段录音？</span>
          <Button variant="destructive" size="xs" onClick={() => void confirmDelete()} disabled={deleting}>
            删除
          </Button>
          <Button variant="outline" size="xs" onClick={() => setConfirming(false)} disabled={deleting}>
            取消
          </Button>
        </div>
      ) : (
        <div className="flex shrink-0 items-center">
          <Button
            variant="ghost"
            size="icon-sm"
            nativeButton={false}
            render={<a href={`${audioUrl}?download=1`} download={`call-assist-${session.id}.wav`} />}
            aria-label="下载 WAV"
            disabled={busy}
          >
            <Download aria-hidden />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => setConfirming(true)} disabled={busy} aria-label="删除录音">
            <Trash2 aria-hidden />
          </Button>
        </div>
      )}
    </li>
  )
}

export function SessionsList({ sessions, error, onDelete }: Props) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">录音</h2>
      {error && <p className="text-xs text-destructive">读不到录音列表：{error}</p>}
      {sessions.length === 0 ? (
        <p className="text-xs text-muted-foreground">每次「开始」到「停止」会自动存成一段录音（只含对方的声音，已去掉前后的无声部分）。</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {sessions.map((session) => (
            <Row key={session.id} session={session} onDelete={onDelete} />
          ))}
        </ul>
      )}
    </section>
  )
}
