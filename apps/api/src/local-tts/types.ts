export type LocalTtsState = "not-installed" | "stopped" | "starting" | "ready" | "error"

export interface LocalTtsStatus {
  state: LocalTtsState
  message?: string
  pid?: number
  port?: number
  loadMs?: number
}
