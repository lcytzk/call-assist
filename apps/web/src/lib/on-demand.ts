import type { HealthStatus } from "@/lib/health"

export const NOT_LOADED_TEXT = "未载入（通话时自动载入）"
export const LOADING_TEXT = "载入中…"

/** With 「本地模型只在通话时载入」 on, a model that is not held is not broken, only not loaded yet. */
export function onDemandStatus(onDemand: boolean, status: HealthStatus): HealthStatus {
  if (!onDemand) return status
  if (status.tone === "busy") return { tone: "busy", text: LOADING_TEXT }
  if (status.tone === "idle") return { tone: "idle", text: NOT_LOADED_TEXT }
  return status
}
