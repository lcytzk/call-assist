import type { LocalTtsStatus } from "@api/local-tts/types"
import type { HealthStatus } from "@/lib/health"

export const NOT_LOADED_TEXT = "未载入"
export const LOADING_TEXT = "载入中…"

/** One local model in the 内存 group: what it is called and how it is doing. */
export interface LocalModelItem {
  key: string
  label: string
  status: HealthStatus
  /** Load time and memory peak, once the model says them. */
  detail?: string
}

/** A local model nobody has loaded is not broken, only not loaded yet. */
export function localModelStatus(loaded: boolean, status: HealthStatus): HealthStatus {
  if (!loaded) return { tone: "idle", text: NOT_LOADED_TEXT }
  if (status.tone === "busy") return { tone: "busy", text: LOADING_TEXT }
  if (status.tone === "idle") return { tone: "idle", text: NOT_LOADED_TEXT }
  return status
}

/** The speech engine has its own states; show them the way the two workers are shown. */
export function localTtsStatus(loaded: boolean, engine: LocalTtsStatus | undefined): HealthStatus {
  if (!loaded) return { tone: "idle", text: NOT_LOADED_TEXT }
  switch (engine?.state) {
    case "ready":
      return { tone: "ok", text: "可用" }
    case "starting":
      return { tone: "busy", text: LOADING_TEXT }
    case "not-installed":
      return { tone: "bad", text: engine.message ?? "未安装" }
    case "error":
      return { tone: "bad", text: engine.message ?? "出错" }
    default:
      return { tone: "idle", text: NOT_LOADED_TEXT }
  }
}

/** How long a model took to load and what it peaked at, for the 内存 group. */
export function loadDetail(status: { loadMs?: number; peakMemoryGb?: number } | undefined): string | undefined {
  if (status?.loadMs === undefined) return undefined
  const time = `载入 ${(status.loadMs / 1000).toFixed(1)} 秒`
  return status.peakMemoryGb === undefined ? time : `${time} · 峰值 ${status.peakMemoryGb.toFixed(1)} GB`
}
