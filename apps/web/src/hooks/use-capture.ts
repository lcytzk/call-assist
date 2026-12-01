import type { SourceId } from "@api/types"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { MonitorPlayer, type RunningSource, startBackendSource, startMicSource, type SourceCallbacks } from "@/lib/capture-client"
import { LevelMeter } from "@/lib/level-meter"
import { PcmBus, SAMPLE_RATE } from "@/lib/pcm"
import { SampleRing } from "@/lib/ring-buffer"
import { SessionStats, type SessionStatsSnapshot } from "@/lib/session-stats"
import { encodeWav } from "@/lib/wav"
import { WaveformBuffer } from "@/lib/waveform"

export const RING_SECONDS = 60
export const WAVEFORM_COLUMNS = 600
const SAMPLES_PER_COLUMN = 720 // 15 ms, so the waveform spans 9 s
const MAX_LOG_LINES = 80

export type CaptureState = "idle" | "starting" | "streaming"

export interface Recording {
  id: number
  createdAt: Date
  source: SourceId
  durationSec: number
  url: string
  filename: string
  bytes: number
}

export interface StartOptions {
  source: SourceId
  serial?: string
  micDeviceId?: string
}

export interface CaptureError {
  message: string
  details: string[]
}

const EMPTY_STATS: SessionStatsSnapshot = { elapsedMs: 0, bytesPerSec: 0, totalBytes: 0, gaps: 0, stalled: false }

function timestampForFilename(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

export function useCapture() {
  const [state, setState] = useState<CaptureState>("idle")
  const [error, setError] = useState<CaptureError>()
  const [logLines, setLogLines] = useState<string[]>([])
  const [stats, setStats] = useState<SessionStatsSnapshot>(EMPTY_STATS)
  const [serverStalls, setServerStalls] = useState(0)
  const [recordings, setRecordings] = useState<Recording[]>([])
  const [monitoring, setMonitoringState] = useState(false)
  const [monitorError, setMonitorError] = useState<string>()

  const parts = useMemo(
    () => ({
      bus: new PcmBus(),
      meter: new LevelMeter(),
      stats: new SessionStats(),
      ring: new SampleRing(RING_SECONDS * SAMPLE_RATE),
      waveform: new WaveformBuffer(WAVEFORM_COLUMNS, SAMPLES_PER_COLUMN),
    }),
    [],
  )
  const running = useRef<RunningSource>(undefined)
  const sourceRef = useRef<SourceId>("test-tone")
  const sampleRateRef = useRef(SAMPLE_RATE)
  const monitor = useRef<MonitorPlayer>(undefined)
  const nextRecordingId = useRef(1)

  useEffect(() => {
    const removers = [
      parts.bus.add(parts.meter),
      parts.bus.add(parts.stats),
      parts.bus.add({ onPcm: (samples) => parts.ring.push(samples), onReset: () => parts.ring.clear() }),
      parts.bus.add({ onPcm: (samples) => parts.waveform.push(samples), onReset: () => parts.waveform.clear() }),
      parts.bus.add({ onPcm: (samples) => monitor.current?.push(samples) }),
    ]
    return () => removers.forEach((remove) => remove())
  }, [parts])

  const appendLog = useCallback((line: string) => setLogLines((lines) => [...lines, line].slice(-MAX_LOG_LINES)), [])

  const finish = useCallback((reason?: string) => {
    running.current = undefined
    setState("idle")
    if (reason) setError((current) => current ?? { message: reason === "disconnected" ? "与后端的连接断开了" : reason, details: [] })
  }, [])

  const start = useCallback(
    async ({ source, serial, micDeviceId }: StartOptions) => {
      running.current?.stop()
      parts.bus.reset()
      sourceRef.current = source
      sampleRateRef.current = SAMPLE_RATE
      setError(undefined)
      setLogLines([])
      setServerStalls(0)
      setStats(EMPTY_STATS)
      setState("starting")

      let ended = false
      const callbacks: SourceCallbacks = {
        onPcm: (samples, sampleRate) => {
          sampleRateRef.current = sampleRate
          parts.bus.push(samples, sampleRate)
        },
        onStreaming: () => setState("streaming"),
        onLog: appendLog,
        onError: (message, details) => setError({ message, details }),
        onServerStats: (serverStats) => setServerStalls(serverStats.stalls),
        onEnded: (reason) => {
          if (ended) return
          ended = true
          finish(reason)
        },
      }

      try {
        running.current =
          source === "mac-input" ? await startMicSource(micDeviceId, callbacks) : startBackendSource(source, serial, callbacks)
      } catch (caught) {
        const message = caught instanceof Error ? `${caught.name}: ${caught.message}` : String(caught)
        setError({ message: `无法打开输入设备（${message}）`, details: [] })
        setState("idle")
      }
    },
    [appendLog, finish, parts],
  )

  const stop = useCallback(() => {
    running.current?.stop()
    running.current = undefined
    setState("idle")
  }, [])

  useEffect(() => {
    if (state === "idle") return
    const timer = setInterval(() => setStats(parts.stats.snapshot()), 250)
    return () => clearInterval(timer)
  }, [state, parts])

  const setMonitoring = useCallback(async (on: boolean) => {
    setMonitorError(undefined)
    if (!on) {
      monitor.current?.stop()
      monitor.current = undefined
      setMonitoringState(false)
      return
    }
    try {
      const player = new MonitorPlayer()
      await player.start()
      monitor.current = player
      setMonitoringState(true)
    } catch (caught) {
      setMonitorError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [])

  const saveRecent = useCallback(() => {
    const samples = parts.ring.snapshot()
    if (samples.length === 0) return
    const createdAt = new Date()
    const source = sourceRef.current
    const wav = encodeWav(samples, sampleRateRef.current)
    const blob = new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" })
    const recording: Recording = {
      id: nextRecordingId.current++,
      createdAt,
      source,
      durationSec: samples.length / sampleRateRef.current,
      url: URL.createObjectURL(blob),
      filename: `call-assist-${source}-${timestampForFilename(createdAt)}.wav`,
      bytes: wav.length,
    }
    setRecordings((list) => [recording, ...list])
  }, [parts])

  useEffect(
    () => () => {
      running.current?.stop()
      monitor.current?.stop()
    },
    [],
  )

  return {
    state,
    error,
    logLines,
    stats,
    serverStalls,
    recordings,
    monitoring,
    monitorError,
    meter: parts.meter,
    waveform: parts.waveform,
    bus: parts.bus,
    start,
    stop,
    setMonitoring,
    saveRecent,
  }
}
