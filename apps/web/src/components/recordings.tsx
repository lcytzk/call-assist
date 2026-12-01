import { Button } from "@workspace/ui/components/button"
import { Download, Save } from "lucide-react"
import type { Recording } from "@/hooks/use-capture"
import { formatKilobytes, formatTimeOfDay } from "@/lib/format"
import { sourceLabel } from "@/lib/sources"

interface Props {
  recordings: Recording[]
  canSave: boolean
  onSave(): void
}

export function Recordings({ recordings, canSave, onSave }: Props) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">录音</h2>
        <Button variant="outline" size="sm" onClick={onSave} disabled={!canSave}>
          <Save data-icon="inline-start" aria-hidden />
          保存最近 60 秒
        </Button>
      </div>
      {recordings.length === 0 ? (
        <p className="text-xs text-muted-foreground">开始接收后随时可以保存；录音只留在这个页面里，关掉页面就没有了，要留请下载。</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {recordings.map((recording) => (
            <li key={recording.id} className="flex flex-col gap-1.5 rounded-lg border px-3 py-2 sm:flex-row sm:items-center">
              <div className="flex shrink-0 flex-col text-xs sm:w-44">
                <span className="font-medium tabular-nums">
                  {formatTimeOfDay(recording.createdAt)} · {recording.durationSec.toFixed(1)} 秒
                </span>
                <span className="truncate text-muted-foreground">
                  {sourceLabel(recording.source)} · {formatKilobytes(recording.bytes)}
                </span>
              </div>
              <audio controls preload="metadata" src={recording.url} className="h-8 w-full min-w-0 sm:flex-1" />
              <Button variant="ghost" size="icon-sm" nativeButton={false} render={<a href={recording.url} download={recording.filename} />} aria-label="下载 WAV">
                <Download aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
