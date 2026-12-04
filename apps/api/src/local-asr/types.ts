export type LocalAsrState = "off" | "starting" | "ready" | "error"

export interface LocalAsrStatus {
  state: LocalAsrState
  message?: string
  pid?: number
  loadMs?: number
  peakMemoryGb?: number
}
