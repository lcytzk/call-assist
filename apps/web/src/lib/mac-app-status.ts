import type { CapturePhase } from "@/hooks/use-capture"
import type { StatusTone } from "./health"

export const PERMISSION_HINT = "在弹出的系统窗口里点「允许」；已拒绝的话到 系统设置 → 隐私与安全性 → 屏幕与系统音频录制 里打开「mac-tap」"

export interface MacAppStatus {
  tone: StatusTone
  text: string
  /** What the user has to do about it. */
  hint?: string
}

interface Input {
  app: string | undefined
  name: string | undefined
  phase: CapturePhase
  error: string | undefined
  awaitingPermission: boolean
}

export function macAppStatus({ app, name, phase, error, awaitingPermission }: Input): MacAppStatus {
  if (!app) return { tone: "idle", text: "没有找到通话 app：先打开它，再点刷新" }
  const label = name ?? app
  if (error) return { tone: "bad", text: `${label} · ${error}`, hint: awaitingPermission || /权限|授权|permission|denied/i.test(error) ? PERMISSION_HINT : undefined }
  switch (phase) {
    case "listening":
      return { tone: "ok", text: `${label} · 正在听` }
    case "ready":
      return { tone: "ok", text: `${label} · 就绪` }
    case "reconnecting":
      return { tone: "busy", text: `${label} · 重连中` }
    case "warming":
    case "starting":
      return awaitingPermission ? { tone: "busy", text: `${label} · 等待系统授权`, hint: PERMISSION_HINT } : { tone: "busy", text: `${label} · 准备中` }
    case "off":
      return { tone: "idle", text: `${label} · 未连接` }
  }
}
