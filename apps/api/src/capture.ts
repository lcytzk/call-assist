export interface CaptureEvents {
  onPcm(mono48k: Int16Array): void
  onLog(line: string): void
  /** `rejected`: the phone refused this audio source, so trying again will not help. */
  onError(message: string, details: string[], kind?: "rejected"): void
  onStreaming(): void
  /** The capture lost its device or stream and is trying again by itself. */
  onReconnecting?(reason: string, attempt: number): void
}

export interface Capture {
  start(events: CaptureEvents): Promise<void>
  /** Idempotent; must leave no child process or adb forward behind. */
  stop(): Promise<void>
  /** Synchronous variant for process exit, where nothing async can finish. */
  stopNow(): void
}

export const FRAME_SAMPLES = 960 // 20 ms at 48 kHz
