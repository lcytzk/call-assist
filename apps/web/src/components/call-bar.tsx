import { Button } from "@workspace/ui/components/button"
import { Switch } from "@workspace/ui/components/switch"
import { cn } from "@workspace/ui/lib/utils"
import { ChevronDown, ChevronUp, Square } from "lucide-react"
import { MiniMeter } from "@/components/live-view"
import type { CapturePhase } from "@/hooks/use-capture"
import { formatClock } from "@/lib/format"
import type { LevelMeter } from "@/lib/level-meter"

interface Props {
  phase: CapturePhase
  speaking: boolean
  elapsedMs: number
  meter: LevelMeter
  suggestReply: boolean
  onSuggestReplyChange: (on: boolean) => void
  expanded: boolean
  onToggleExpanded: () => void
  onStop: () => void
}

function describe(phase: CapturePhase, speaking: boolean): { text: string; dot: string } {
  if (phase === "reconnecting") return { text: "重连中…", dot: "bg-amber-500" }
  if (phase === "starting") return { text: "正在启动…", dot: "bg-muted-foreground/50" }
  return speaking ? { text: "对方在说话", dot: "bg-emerald-500" } : { text: "正在听", dot: "bg-emerald-500" }
}

export function CallBar({ phase, speaking, elapsedMs, meter, suggestReply, onSuggestReplyChange, expanded, onToggleExpanded, onStop }: Props) {
  const state = describe(phase, speaking)
  const Chevron = expanded ? ChevronUp : ChevronDown
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border bg-card px-3 py-2 sm:flex-row sm:items-center sm:gap-4" role="status" aria-live="polite">
      <div className="flex items-center gap-3 sm:contents">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
          <span className="relative grid size-3.5 shrink-0 place-items-center" aria-hidden>
            {phase === "listening" && <span className="absolute inline-flex size-3.5 animate-ping rounded-full bg-emerald-500/40" />}
            <span className={cn("relative size-2.5 rounded-full", state.dot)} />
          </span>
          <span className={cn("truncate text-sm font-semibold", speaking && "text-emerald-700 dark:text-emerald-300")}>{state.text}</span>
          <span className="text-sm text-muted-foreground tabular-nums">{formatClock(elapsedMs)}</span>
        </div>
        <Button variant="destructive" className="h-8 px-3 sm:order-last" onClick={onStop}>
          <Square data-icon="inline-start" aria-hidden />
          停止
        </Button>
      </div>
      <div className="flex items-center gap-3 sm:contents">
        <MiniMeter meter={meter} />
        <label className="flex shrink-0 items-center gap-2 text-sm">
          <span>建议回复</span>
          <Switch checked={suggestReply} onCheckedChange={onSuggestReplyChange} />
        </label>
        <Button variant="ghost" className="h-8 shrink-0 px-2" aria-expanded={expanded} onClick={onToggleExpanded}>
          {expanded ? "收起" : "展开"}
          <Chevron data-icon="inline-end" aria-hidden />
        </Button>
      </div>
    </div>
  )
}
