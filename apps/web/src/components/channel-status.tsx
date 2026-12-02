import { cn } from "@workspace/ui/lib/utils"
import { Mic, MicOff } from "lucide-react"
import { type ReactNode, useSyncExternalStore } from "react"
import type { SttStatus } from "@/lib/conversation"
import type { MicState } from "@/lib/mic-capture"
import type { LevelStore } from "@/lib/mic-pcm"

export interface MicView {
  /** The microphone is switched on in the settings and recognition is on. */
  enabled: boolean
  state: MicState
  level: LevelStore
}

type Tone = "idle" | "ok" | "warn" | "bad"
interface Label {
  text: string
  tone: Tone
}

export const TONE: Record<Tone, string> = {
  idle: "bg-muted text-muted-foreground",
  ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  warn: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  bad: "bg-destructive/15 text-destructive",
}

export function sttLabel(stt: SttStatus): Label | undefined {
  switch (stt.state) {
    case "unconfigured":
      return { text: "未配置", tone: "warn" }
    case "connecting":
      return { text: "识别连接中", tone: "idle" }
    case "live":
      return { text: "识别中", tone: "ok" }
    case "reconnecting":
      return { text: `识别重连中${stt.reconnects ? `（第 ${stt.reconnects} 次）` : ""}`, tone: "warn" }
    case "error":
      return { text: "识别出错", tone: "bad" }
    case "closed":
      return { text: "识别已断开", tone: "warn" }
    default:
      return undefined
  }
}

export function mineLabel(mic: MicView, stt: SttStatus, otherShown: boolean): Label | undefined {
  if (!mic.enabled) return otherShown ? { text: "关", tone: "idle" } : undefined
  switch (mic.state.kind) {
    case "error":
      return { text: mic.state.message, tone: mic.state.code === "not-found" ? "warn" : "bad" }
    case "starting":
      return { text: "麦克风启动中", tone: "idle" }
    case "live":
      return sttLabel(stt) ?? { text: "识别连接中", tone: "idle" }
    default:
      return undefined
  }
}

function MicLevelBar({ level }: { level: LevelStore }) {
  const value = useSyncExternalStore(level.subscribe, level.getSnapshot)
  return (
    <span className="h-1 w-10 overflow-hidden rounded-full bg-foreground/10" role="img" aria-label="麦克风音量">
      <span className="block h-full origin-left rounded-full bg-sky-500 transition-transform duration-75" style={{ transform: `scaleX(${value})` }} />
    </span>
  )
}

function Chip({ label, title, tone, icon, trailing }: { label: string; title?: string; tone: Tone; icon?: ReactNode; trailing?: ReactNode }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs", TONE[tone])} title={title}>
      {icon}
      <span className="min-w-0 truncate">{label}</span>
      {trailing}
    </span>
  )
}

interface Props {
  other: SttStatus
  me: SttStatus
  mic: MicView
}

/** One compact line: how the two channels are doing. */
export function ChannelStatus({ other, me, mic }: Props) {
  const otherLabel = sttLabel(other)
  const mine = mineLabel(mic, me, Boolean(otherLabel))
  return (
    <>
      {otherLabel && <Chip label={`对方 · ${otherLabel.text}`} tone={otherLabel.tone} title={other.message} />}
      {mine && (
        <Chip
          label={`我 · ${mine.text}`}
          tone={mine.tone}
          title={me.message}
          icon={mic.enabled ? <Mic className="size-3 shrink-0" aria-hidden /> : <MicOff className="size-3 shrink-0" aria-hidden />}
          trailing={mic.enabled && mic.state.kind === "live" ? <MicLevelBar level={mic.level} /> : undefined}
        />
      )}
    </>
  )
}
