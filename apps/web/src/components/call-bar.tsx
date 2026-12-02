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
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 rounded-xl border bg-card px-3 py-2 sm:flex-nowrap sm:gap-x-4" role="status" aria-live="polite">
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
        <span className="relative grid size-3.5 shrink-0 place-items-center" aria-hidden>
          {phase === "listening" && <span className="absolute inline-flex size-3.5 animate-ping rounded-full bg-emerald-500/40" />}
          <span className={cn("relative size-2.5 rounded-full", state.dot)} />
        </span>
        <span className={cn("truncate text-sm font-semibold whitespace-nowrap", speaking && "text-emerald-700 dark:text-emerald-300")}>{state.text}</span>
        <span className="text-xs text-muted-foreground tabular-nums sm:text-sm">{formatClock(elapsedMs)}</span>
      </div>
      <MiniMeter meter={meter} className="order-last h-1 basis-full sm:order-none sm:h-2 sm:basis-auto" />
      <label className="flex shrink-0 items-center gap-1.5 text-xs sm:text-sm">
        <span>建议回复</span>
        <Switch checked={suggestReply} onCheckedChange={onSuggestReplyChange} />
      </label>
      <Button variant="ghost" className="size-8 shrink-0 p-0 sm:w-auto sm:px-2" aria-label={expanded ? "收起" : "展开"} aria-expanded={expanded} onClick={onToggleExpanded}>
        <span className="hidden sm:inline">{expanded ? "收起" : "展开"}</span>
        <Chevron aria-hidden />
      </Button>
      <Button variant="destructive" className="h-8 shrink-0 px-3" onClick={onStop}>
        <Square data-icon="inline-start" aria-hidden />
        停止
      </Button>
    </div>
  )
}
