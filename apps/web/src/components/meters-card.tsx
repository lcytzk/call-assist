import { TriangleAlert } from "lucide-react"
import { LiveView } from "@/components/live-view"
import type { useCapture } from "@/hooks/use-capture"
import { formatClock, formatKilobytes } from "@/lib/format"

const EXPECTED_KILOBYTES_PER_SECOND = 96

type Capture = ReturnType<typeof useCapture>

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">
        {value}
        {note && <span className="ml-1 font-normal text-muted-foreground">（{note}）</span>}
      </dd>
    </div>
  )
}

export function CaptureErrorAlert({ error }: { error: Capture["error"] }) {
  if (!error) return null
  return (
    <div role="alert" className="flex flex-col gap-1 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-sm">
      <div className="flex items-start gap-2 font-medium text-destructive">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="min-w-0 break-words">{error.message}</span>
      </div>
      {error.details.length > 0 && (
        <pre className="overflow-x-auto font-mono text-xs break-words whitespace-pre-wrap text-foreground/80">{error.details.join("\n")}</pre>
      )}
    </div>
  )
}

export function MetersCard({ capture, autoGain, showWaveform }: { capture: Capture; autoGain: boolean; showWaveform: boolean }) {
  const { stats, serverStats, logLines } = capture
  return (
    <section className="flex min-w-0 flex-col gap-3">
      {showWaveform && <LiveView meter={capture.meter} waveform={capture.waveform} levels={capture.levels} autoGain={autoGain} active={capture.recording} />}

      <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-xs sm:grid-cols-6">
        <Stat label="已接收时长" value={formatClock(stats.elapsedMs)} />
        <Stat label="速率" value={`${(stats.bytesPerSec / 1000).toFixed(1)} kB/s`} note={`应为 ${EXPECTED_KILOBYTES_PER_SECOND}`} />
        <Stat label="断流次数" value={String(stats.gaps)} note={serverStats.stalls ? `后端 ${serverStats.stalls}` : undefined} />
        <Stat label="重连次数" value={String(serverStats.reconnects)} />
        <Stat label="启动用时" value={capture.startLatencyMs === undefined ? "—" : `${capture.startLatencyMs} ms`} />
        <Stat label="累计" value={formatKilobytes(stats.totalBytes)} />
      </dl>

      {logLines.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">设备与后端日志（{logLines.length} 行）</summary>
          <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-muted/50 p-2 font-mono break-words whitespace-pre-wrap">{logLines.join("\n")}</pre>
        </details>
      )}
    </section>
  )
}
