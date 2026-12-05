import { AudioLines, Clock } from "lucide-react"
import type { CapturePhase } from "@/hooks/use-capture"
import { cn } from "@workspace/ui/lib/utils"

interface Props {
  phase: CapturePhase
  speaking: boolean
  phoneConnected: boolean
  onMac?: boolean
}

type Tone = "idle" | "ok" | "warn"

interface View {
  title: string
  detail: string
  tone: Tone
}

function describeMac(phase: CapturePhase): View {
  switch (phase) {
    case "listening":
      return { title: "已启动，正在听", detail: "现在可以在 Mac 上打电话，对方的声音会被录下来。", tone: "ok" }
    case "starting":
      return { title: "正在启动…", detail: "马上就好。", tone: "idle" }
    case "reconnecting":
      return { title: "重连中…", detail: "连上后会自动继续。", tone: "warn" }
    case "ready":
      return { title: "已就绪", detail: "按「开始」，再在 Mac 上打电话。", tone: "idle" }
    case "warming":
      return { title: "正在准备…", detail: "连接通话 app 的声音；第一次要在系统窗口里允许「屏幕与系统音频录制」。", tone: "idle" }
    case "off":
      return { title: "未就绪", detail: "选好通话 app 后按「开始」连接。", tone: "idle" }
  }
}

function describe(phase: CapturePhase, phoneConnected: boolean): View {
  switch (phase) {
    case "listening":
      return { title: "已启动，正在听", detail: "现在可以在手机上打电话（楽天 Link 或自带拨号），对方的声音会被录下来。", tone: "ok" }
    case "starting":
      return { title: "正在启动…", detail: "马上就好。", tone: "idle" }
    case "reconnecting":
      return { title: "手机断开，正在重连…", detail: "接上后会自动继续，不用重新开始。", tone: "warn" }
    case "ready":
      return { title: "已就绪", detail: "按「开始」，再在手机上打电话。", tone: "idle" }
    case "warming":
      return { title: "正在准备…", detail: "连接手机的声音通道，准备好后按「开始」会立刻生效。", tone: "idle" }
    case "off":
      return phoneConnected
        ? { title: "未就绪", detail: "按「开始」重新连接手机。", tone: "idle" }
        : { title: "未连接手机", detail: "用 USB 线连上手机并打开 USB 调试。", tone: "idle" }
  }
}

const DOT: Record<Tone, string> = {
  idle: "bg-muted-foreground/40",
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
}

export function StatusPanel({ phase, speaking, phoneConnected, onMac }: Props) {
  const view = onMac ? describeMac(phase) : describe(phase, phoneConnected)
  const live = phase === "listening"
  return (
    <div className="flex flex-col gap-1.5" role="status" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className="flex items-center gap-2">
          <span className="relative grid size-3.5 shrink-0 place-items-center" aria-hidden>
            {live && <span className="absolute inline-flex size-3.5 animate-ping rounded-full bg-emerald-500/40" />}
            <span className={cn("relative size-2.5 rounded-full", DOT[view.tone])} />
          </span>
          <h2 className="text-base leading-tight font-semibold">{view.title}</h2>
        </span>
        <p className="min-w-0 text-xs leading-snug text-muted-foreground">{view.detail}</p>
      </div>
      {live && (
        <div
          className={cn(
            "flex h-8 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors",
            speaking ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground",
          )}
        >
          {speaking ? <AudioLines className="size-4" aria-hidden /> : <Clock className="size-4" aria-hidden />}
          {speaking ? "对方在说话" : "等待对方说话"}
        </div>
      )}
    </div>
  )
}
