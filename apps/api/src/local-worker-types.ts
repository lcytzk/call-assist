export type LocalWorkerState = "off" | "starting" | "ready" | "error"

export interface LocalWorkerStatus {
  state: LocalWorkerState
  message?: string
  pid?: number
  loadMs?: number
  peakMemoryGb?: number
}
