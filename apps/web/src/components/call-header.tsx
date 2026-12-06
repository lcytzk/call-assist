import { Button } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"
import { Activity, History, Mic, MicOff, LayoutDashboard, PinOff, Play, Settings, SlidersHorizontal, Square } from "lucide-react"
import type { ReactNode } from "react"
import { MiniMeter } from "@/components/live-view"
import type { CapturePhase } from "@/hooks/use-capture"
import { formatClock } from "@/lib/format"
import type { Health } from "@/lib/health"
import { INJECTION_TEXT, type InjectionView } from "@/lib/injection-view"
import type { LevelMeter } from "@/lib/level-meter"

function describe(phase: CapturePhase, speaking: boolean): { text: string; dot: string } {
  if (phase === "reconnecting") return { text: "重连中…", dot: "bg-amber-500" }
  if (phase === "starting") return { text: "正在启动…", dot: "bg-muted-foreground/50" }
  return speaking ? { text: "对方在说话", dot: "bg-emerald-500" } : { text: "正在听", dot: "bg-emerald-500" }
}

interface CallStateProps {
  phase: CapturePhase
  speaking: boolean
  elapsedMs: number
}

function CallState({ phase, speaking, elapsedMs }: CallStateProps) {
  const state = describe(phase, speaking)
  return (
    <div className="flex shrink-0 items-center gap-2" role="status" aria-live="polite">
      <span className="relative grid size-3.5 shrink-0 place-items-center" aria-hidden>
        {phase === "listening" && <span className="absolute inline-flex size-3.5 animate-ping rounded-full bg-emerald-500/40" />}
        <span className={cn("relative size-2.5 rounded-full", state.dot)} />
      </span>
      <span className={cn("text-sm font-medium whitespace-nowrap", speaking && "text-emerald-700 dark:text-emerald-300")}>{state.text}</span>
      <span className="text-sm text-muted-foreground tabular-nums">{formatClock(elapsedMs)}</span>
    </div>
  )
}

function StopButton({ onStop }: { onStop: () => void }) {
  return (
    <Button variant="destructive" className="shrink-0" onClick={onStop}>
      <Square data-icon="inline-start" aria-hidden />
      停止
    </Button>
  )
}

export interface MicCallProps {
  muted: boolean
  onToggle: () => void
  injection: InjectionView
}

const INJECTION_DOT: Record<InjectionView["kind"], string> = { idle: "bg-muted-foreground/40", connecting: "bg-amber-500 animate-pulse", connected: "bg-emerald-500", error: "bg-destructive" }

/** The Mac microphone in the phone call: one click mutes it, so the user can switch to 代我说 while stuck. */
export function MicCallButton({ muted, onToggle, injection }: MicCallProps) {
  const Icon = muted ? MicOff : Mic
  const state = INJECTION_TEXT[injection.kind]
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <Button
        variant={muted ? "destructive" : "outline"}
        size="sm"
        className="gap-1.5"
        aria-pressed={!muted}
        aria-label={muted ? "电脑麦克风：关，点一下打开" : "电脑麦克风：开，点一下关掉"}
        title={muted ? "对方听不到你。点一下打开" : "你对着电脑说的话，对方能听到。点一下关掉"}
        onClick={onToggle}
      >
        <Icon data-icon="inline-start" aria-hidden />
        {muted ? "电脑麦克风：关" : "电脑麦克风：开"}
      </Button>
      <span className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground" role="status" title={injection.kind === "error" ? injection.message : `通话接入：${state}`}>
        <span className={cn("size-1.5 rounded-full", INJECTION_DOT[injection.kind])} aria-hidden />
        {state}
      </span>
    </div>
  )
}

export interface StatusPart {
  label: string
  health: Health
  use?: string
}

const HEALTH_DOT = { ok: "bg-emerald-500", missing: "bg-amber-500", error: "bg-destructive", unknown: "bg-muted-foreground/40", starting: "bg-amber-500 animate-pulse" } as const

function healthText(health: Health): string {
  if (health.kind === "ok") return "可用"
  if (health.kind === "starting") return "启动中"
  if (health.kind === "missing") return `未配置 ${health.names.join("、")}`
  if (health.kind === "error") return `错误：${health.message}`
  return ""
}

function StatusChip({ name, part, emptyText }: { name: string; part?: StatusPart; emptyText: string }) {
  if (!part) {
    return (
      <span className="shrink-0 whitespace-nowrap">
        {name}：{emptyText}
      </span>
    )
  }
  const text = healthText(part.health)
  return (
    <span className="flex max-w-60 min-w-0 shrink-0 items-center gap-1.5 whitespace-nowrap" title={`${name}：${part.label}${part.use ? ` · ${part.use}` : ""}${text ? ` · ${text}` : ""}`}>
      <span className={cn("size-1.5 shrink-0 rounded-full", HEALTH_DOT[part.health.kind])} aria-hidden />
      <span className="truncate">
        {name} {part.label}
        {(part.health.kind === "missing" || part.health.kind === "error") && <span className={part.health.kind === "error" ? "text-destructive" : undefined}> · {text}</span>}
      </span>
    </span>
  )
}

/** Recognizer and model as one-line chips; a failing one shows why. */
export function StatusLine({ recognition, translation, model, onOpenSettings, className }: { recognition?: StatusPart; translation?: StatusPart; model?: StatusPart; onOpenSettings?: () => void; className?: string }) {
  return (
    <p className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground", className)}>
      <StatusChip name="识别" part={recognition} emptyText="已关" />
      {translation && <StatusChip name="翻译" part={translation} emptyText="已关" />}
      <StatusChip name="模型" part={model} emptyText="未使用" />
      {onOpenSettings && (
        <button type="button" onClick={onOpenSettings} className="py-1 text-primary underline-offset-4 hover:underline">
          去设置
        </button>
      )}
    </p>
  )
}

interface HeaderProps extends CallStateProps {
  /** The phone, or the Mac app, whichever the call is on. */
  device: ReactNode
  recording: boolean
  warming: boolean
  ready: boolean
  canStart: boolean
  onStart: () => void
  onStop: () => void
  meter: LevelMeter
  switchesOpen: boolean
  onToggleSwitches: () => void
  status: ReactNode
  onOpenDetails: () => void
  onOpenRecordings: () => void
  onOpenSettings: () => void
  /** The microphone into the call, when that is switched on. */
  micCall?: MicCallProps
  /** Only where the panels can be rearranged. */
  onResetLayout?: () => void
}

function HeaderIconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Button variant="ghost" size="sm" className="shrink-0 gap-1.5 px-2 text-muted-foreground hover:text-foreground" aria-label={label} onClick={onClick}>
      {children}
      <span className="hidden xl:inline">{label}</span>
    </Button>
  )
}

export function CallHeader(props: HeaderProps) {
  const { recording, phase } = props
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border bg-card px-3 py-1.5">
      <h1 className="text-base font-semibold tracking-tight whitespace-nowrap">电话助手</h1>
      {props.device}

      {recording ? (
        <>
          <CallState phase={phase} speaking={props.speaking} elapsedMs={props.elapsedMs} />
          <MiniMeter meter={props.meter} className="hidden h-1.5 w-20 flex-none sm:block" />
          <StopButton onStop={props.onStop} />
        </>
      ) : (
        <div className="flex shrink-0 items-center gap-2">
          <Button onClick={props.onStart} disabled={!props.canStart}>
            <Play data-icon="inline-start" aria-hidden />
            开始
          </Button>
          {props.ready && <span className="text-xs text-emerald-700 dark:text-emerald-300">已就绪</span>}
          {props.warming && <span className="text-xs text-muted-foreground">准备中…</span>}
        </div>
      )}

      {props.micCall && <MicCallButton {...props.micCall} />}

      <div className="hidden min-w-0 flex-1 xl:block">{props.status}</div>

      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {props.onResetLayout && (
          <Button variant="ghost" size="icon" aria-label="恢复默认布局" title="恢复默认布局" onClick={props.onResetLayout}>
            <LayoutDashboard aria-hidden />
          </Button>
        )}
        <Button variant="ghost" size="icon" aria-label="开关" aria-pressed={props.switchesOpen} title="开关" className={cn(props.switchesOpen && "bg-muted")} onClick={props.onToggleSwitches}>
          <SlidersHorizontal aria-hidden />
        </Button>
        <HeaderIconButton label="详情" onClick={props.onOpenDetails}>
          <Activity aria-hidden />
        </HeaderIconButton>
        <HeaderIconButton label="录音" onClick={props.onOpenRecordings}>
          <History aria-hidden />
        </HeaderIconButton>
        <Button variant="ghost" size="icon" aria-label="设置" onClick={props.onOpenSettings}>
          <Settings aria-hidden />
        </Button>
      </div>
    </header>
  )
}

interface PinnedBarProps extends CallStateProps {
  recording: boolean
  onStop: () => void
  onUnpin: () => void
  micCall?: MicCallProps
}

/** All that stays on screen while the conversation is pinned. */
export function PinnedBar({ recording, phase, speaking, elapsedMs, onStop, onUnpin, micCall }: PinnedBarProps) {
  return (
    <div className="flex shrink-0 items-center gap-3 rounded-xl border bg-card px-3 py-1">
      {recording ? <CallState phase={phase} speaking={speaking} elapsedMs={elapsedMs} /> : <span className="text-sm text-muted-foreground">没有通话</span>}
      <span className="flex-1" />
      {micCall && <MicCallButton {...micCall} />}
      {recording && <StopButton onStop={onStop} />}
      <Button variant="ghost" size="sm" className="gap-1.5" aria-label="取消固定" onClick={onUnpin}>
        <PinOff aria-hidden />
        <span className="hidden sm:inline">取消固定</span>
      </Button>
    </div>
  )
}
