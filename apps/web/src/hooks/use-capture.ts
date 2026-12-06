import type { ServerMessage, SessionSummary, SourceId, TranscriptEntry } from "@api/types"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { captureDisabled } from "@/lib/capture-flag"
import { type BeginConfig, type LinkHandle, MonitorPlayer, openLink } from "@/lib/capture-client"
import type { Conversation } from "@/lib/conversation"
import { mayOpenLink, shouldRetakeLink, showReplacedError } from "@/lib/link-policy"
import { LevelMeter } from "@/lib/level-meter"
import { MicCapture, type MicState } from "@/lib/mic-capture"
import { micModeMessage, micPlan } from "@/lib/mic-plan"
import { PcmBus, SAMPLE_RATE } from "@/lib/pcm"
import { SessionStats, type SessionStatsSnapshot } from "@/lib/session-stats"
import { WaveformBuffer } from "@/lib/waveform"

export const WAVEFORM_COLUMNS = 600
const SAMPLES_PER_COLUMN = 720 // 15 ms, so the waveform spans 9 s
const MAX_LOG_LINES = 80
const RELINK_DELAY_MS = 2000
const MAX_RELINK_DELAY_MS = 30_000
const TRANSPORT_ERROR: CaptureError = { message: "无法连接到后端的音频通道，正在重试", details: [] }
const REPLACED_ERROR: CaptureError = { message: "手机音频已被另一个页面接管，按「开始」可接回", details: [] }
const OPEN_DEBOUNCE_MS = 150
const CAPTURE_DISABLED = captureDisabled(location.search)

/**
 * off: no link (no phone, or the link failed); warming: the capture is starting in the
 * background; ready: it runs and audio is discarded until 开始; starting: 开始 pressed before
 * the capture was up; listening: audio is flowing and being saved; reconnecting: the phone dropped.
 */
export type CapturePhase = "off" | "warming" | "ready" | "starting" | "listening" | "reconnecting"

export interface CaptureTarget {
  source: SourceId
  serial: string
}

export interface CaptureError {
  message: string
  details: string[]
}

type StatusMessage = Extract<ServerMessage, { type: "status" }>
type LevelsMessage = Extract<ServerMessage, { type: "levels" }>
type ServerStats = Pick<Extract<ServerMessage, { type: "stats" }>, "stalls" | "reconnects">

const EMPTY_STATS: SessionStatsSnapshot = {
  elapsedMs: 0,
  bytesPerSec: 0,
  totalBytes: 0,
  gaps: 0,
  stalled: false,
}
const NO_SERVER_STATS: ServerStats = { stalls: 0, reconnects: 0 }

export interface MicSettings {
  enabled: boolean
  deviceId?: string
}

export interface MicToCallSettings {
  on: boolean
  muted: boolean
}

export function useCapture(
  target: CaptureTarget | undefined,
  autoGain: boolean,
  onRecorded: (session: SessionSummary) => void,
  conversation: Conversation,
  getBeginConfig: () => BeginConfig,
  micSettings: MicSettings,
  micToCall: MicToCallSettings = { on: false, muted: false },
) {
  const [linkState, setLinkState] = useState<StatusMessage["state"] | "none">("none")
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState<CaptureError>()
  const [logLines, setLogLines] = useState<string[]>([])
  const [stats, setStats] = useState<SessionStatsSnapshot>(EMPTY_STATS)
  const [serverStats, setServerStats] = useState<ServerStats>(NO_SERVER_STATS)
  const [levels, setLevels] = useState<LevelsMessage>()
  const [startLatencyMs, setStartLatencyMs] = useState<number>()
  const [monitoring, setMonitoringState] = useState(false)
  const [monitorError, setMonitorError] = useState<string>()
  const [micState, setMicState] = useState<MicState>({ kind: "off" })

  const parts = useMemo(
    () => ({
      bus: new PcmBus(),
      meter: new LevelMeter(),
      stats: new SessionStats(),
      waveform: new WaveformBuffer(WAVEFORM_COLUMNS, SAMPLES_PER_COLUMN),
    }),
    [],
  )
  const link = useRef<LinkHandle>(undefined)
  const [mic] = useState(() => new MicCapture())
  const micSettingsRef = useRef(micSettings)
  const micToCallRef = useRef(micToCall)
  const micRunning = useRef<{ deviceId?: string }>(undefined)
  const modeSent = useRef(false)
  const openRef = useRef<(record: boolean) => void>(() => {})
  const monitor = useRef<MonitorPlayer>(undefined)
  const recordingRef = useRef(false)
  const beganAt = useRef<number>(undefined)
  const autoGainRef = useRef(autoGain)
  const onRecordedRef = useRef(onRecorded)
  const configRef = useRef(getBeginConfig)

  useEffect(() => {
    autoGainRef.current = autoGain
    link.current?.setAutoGain(autoGain)
  }, [autoGain])

  useEffect(() => {
    micSettingsRef.current = micSettings
    micToCallRef.current = micToCall
  }, [micSettings, micToCall])

  const startMic = useCallback(
    (deviceId?: string) => {
      if (micRunning.current && micRunning.current.deviceId === deviceId) return
      micRunning.current = { deviceId }
      mic.start(deviceId)
    },
    [mic],
  )
  const stopMic = useCallback(() => {
    micRunning.current = undefined
    mic.stop()
  }, [mic])

  const linkStreaming = linkState === "streaming"
  useEffect(() => {
    const plan = micPlan({ micToCall: micToCall.on, linkStreaming, recording: recordingRef.current, recognition: micSettings.enabled, running: Boolean(micRunning.current) })
    if (plan === "start") startMic(micSettings.deviceId)
    else if (plan === "stop") stopMic()
  }, [micToCall.on, linkStreaming, micSettings.deviceId, micSettings.enabled, startMic, stopMic])

  useEffect(() => {
    const message = micModeMessage({ ...micToCall, sentOn: modeSent.current, linkStreaming })
    if (!message) return
    modeSent.current = message.on
    link.current?.setMicToCall(message.on, message.muted)
  }, [micToCall.on, micToCall.muted, linkStreaming])

  useEffect(() => {
    mic.setCallbacks({
      onChunk: (pcm) => link.current?.sendPcm(pcm.buffer as ArrayBuffer),
      onState: setMicState,
    })
    return () => mic.stop()
  }, [mic])

  useEffect(() => {
    onRecordedRef.current = onRecorded
    configRef.current = getBeginConfig
  }, [onRecorded, getBeginConfig])

  useEffect(() => {
    const removers = [
      parts.bus.add(parts.meter),
      parts.bus.add(parts.stats),
      parts.bus.add({
        onPcm: (samples) => parts.waveform.push(samples),
        onReset: () => parts.waveform.clear(),
      }),
      parts.bus.add({ onPcm: (samples) => monitor.current?.push(samples) }),
    ]
    return () => removers.forEach((remove) => remove())
  }, [parts])

  const appendLog = useCallback((line: string) => setLogLines((lines) => [...lines, line].slice(-MAX_LOG_LINES)), [])

  const targetKey = target ? `${target.source}|${target.serial}` : ""
  useEffect(() => {
    if (!target || CAPTURE_DISABLED) return
    let cancelled = false
    let relink: ReturnType<typeof setTimeout> | undefined
    let transportBackoffMs = RELINK_DELAY_MS
    let transportFailed = false
    let replaced = false
    let waitingForVisible = false
    const pageVisible = () => document.visibilityState === "visible"

    const open = (record: boolean) => {
      if (cancelled || !mayOpenLink({ visible: pageVisible() }, record)) return
      replaced = false
      link.current?.close()
      setLinkState("starting")
      const handle: LinkHandle = openLink(
        {
          source: target.source,
          serial: target.serial,
          autoGain: autoGainRef.current,
          record,
          config: record ? configRef.current() : undefined,
        },
        {
          onStatus: (status) => {
            setLinkState(status.state)
            replaced = status.state === "stopped" && status.reason === "replaced"
            if (status.state === "streaming") {
              transportBackoffMs = RELINK_DELAY_MS
              if (transportFailed) setError((current) => (current === TRANSPORT_ERROR ? undefined : current))
              transportFailed = false
            }
          },
          onPcm: (samples) => {
            if (!recordingRef.current) return
            if (beganAt.current !== undefined) {
              const elapsed = Math.round(performance.now() - beganAt.current)
              beganAt.current = undefined
              setStartLatencyMs(elapsed)
              appendLog(`从按下开始到收到第一帧：${elapsed} ms`)
            }
            parts.bus.push(samples, SAMPLE_RATE)
          },
          onLevels: setLevels,
          onStats: (serverStat) =>
            setServerStats({
              stalls: serverStat.stalls,
              reconnects: serverStat.reconnects,
            }),
          onLog: appendLog,
          onError: (message, details) => setError({ message, details }),
          onTransportError: () => {
            transportFailed = true
            setError(TRANSPORT_ERROR)
          },
          onRecorded: (session) => onRecordedRef.current(session),
          onTranscript: (message) => conversation.handleServer(message),
          onClosed: (finalClose) => {
            if (link.current !== handle) return
            link.current = undefined
            const wasRecording = recordingRef.current
            recordingRef.current = false
            modeSent.current = false
            stopMic()
            setRecording(false)
            setLinkState("none")
            if (replaced) {
              if (showReplacedError(wasRecording)) setError(REPLACED_ERROR)
              return
            }
            if (finalClose || cancelled) return
            const delay = transportFailed ? transportBackoffMs : RELINK_DELAY_MS
            if (transportFailed) transportBackoffMs = Math.min(transportBackoffMs * 2, MAX_RELINK_DELAY_MS)
            relink = setTimeout(openQuietly, delay)
          },
        },
      )
      link.current = handle
    }
    const openQuietly = () => {
      if (pageVisible()) open(false)
      else waitingForVisible = true
    }
    const onVisibilityChange = () => {
      if (cancelled || link.current) return
      const retake = shouldRetakeLink({ visible: pageVisible(), recording: recordingRef.current, replaced })
      if (!(waitingForVisible && pageVisible()) && !retake) return
      waitingForVisible = false
      open(false)
    }
    document.addEventListener("visibilitychange", onVisibilityChange)
    openRef.current = open
    const first = setTimeout(openQuietly, OPEN_DEBOUNCE_MS)

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange)
      cancelled = true
      clearTimeout(first)
      clearTimeout(relink)
      link.current?.close()
      link.current = undefined
      recordingRef.current = false
    }
    // the target is compared by value through targetKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, parts, appendLog, conversation, stopMic])

  const begin = useCallback(() => {
    parts.bus.reset()
    recordingRef.current = true
    beganAt.current = performance.now()
    setRecording(true)
    setError(undefined)
    setStats(EMPTY_STATS)
    setServerStats(NO_SERVER_STATS)
    setLevels(undefined)
    setStartLatencyMs(undefined)
    conversation.reset()
    if (link.current) link.current.begin(configRef.current())
    else openRef.current(true)
    const { enabled, deviceId } = micSettingsRef.current
    if (enabled) startMic(deviceId)
  }, [parts, conversation, startMic])

  const sendEntry = useCallback((patch: Partial<TranscriptEntry> & { id: string }) => link.current?.sendEntry(patch), [])

  const sendTopic = useCallback((topic: string) => link.current?.setTopic(topic), [])

  const stop = useCallback(() => {
    recordingRef.current = false
    setRecording(false)
    if (!(micToCallRef.current.on && link.current)) stopMic()
    link.current?.stop()
  }, [stopMic])

  useEffect(() => {
    if (!recording) return
    const timer = setInterval(() => setStats(parts.stats.snapshot()), 250)
    return () => clearInterval(timer)
  }, [recording, parts])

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

  useEffect(
    () => () => {
      monitor.current?.stop()
    },
    [],
  )

  const phase: CapturePhase =
    linkState === "none" || linkState === "stopped"
      ? "off"
      : linkState === "reconnecting"
        ? "reconnecting"
        : linkState === "streaming"
          ? recording
            ? "listening"
            : "ready"
          : recording
            ? "starting"
            : "warming"

  return {
    phase,
    recording,
    error,
    logLines,
    stats,
    serverStats,
    levels: recording ? levels : undefined,
    speaking: recording && phase === "listening" && Boolean(levels?.speaking),
    startLatencyMs,
    monitoring,
    monitorError,
    micState,
    micLevel: mic.level,
    meter: parts.meter,
    waveform: parts.waveform,
    bus: parts.bus,
    begin,
    stop,
    sendEntry,
    sendTopic,
    setMonitoring,
  }
}
