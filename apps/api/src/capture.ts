export interface CaptureEvents {
  onPcm(mono48k: Int16Array): void
  onLog(line: string): void
  onError(message: string, details: string[]): void
  onStreaming(): void
}

export interface Capture {
  start(events: CaptureEvents): Promise<void>
  /** Idempotent; must leave no child process or adb forward behind. */
  stop(): Promise<void>
  /** Synchronous variant for process exit, where nothing async can finish. */
  stopNow(): void
}

export const FRAME_SAMPLES = 960 // 20 ms at 48 kHz
