import type { SourceId } from "@api/types"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Switch } from "@workspace/ui/components/switch"
import { Check, Play, Square, TriangleAlert } from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { LiveView } from "@/components/live-view"
import { PhoneStatus } from "@/components/phone-status"
import { SessionsList } from "@/components/sessions-list"
import { StatusPanel } from "@/components/status-panel"
import { useCapture } from "@/hooks/use-capture"
import { useDevices } from "@/hooks/use-devices"
import { useSessions } from "@/hooks/use-sessions"
import { formatClock, formatKilobytes } from "@/lib/format"
import { loadPreferences, savedSource, savePreferences } from "@/lib/preferences"
import { ORDINARY_CALL, PHONE_SOUND } from "@/lib/sources"

const EXPECTED_KILOBYTES_PER_SECOND = 96

export function App() {
  const { devices, loading, fetchError, refresh } = useDevices()
  const sessions = useSessions()

  const [source, setSource] = useState<SourceId>(() => savedSource(loadPreferences()))
  const [serial, setSerial] = useState(() => loadPreferences().serial)
  const [autoGain, setAutoGain] = useState(() => loadPreferences().autoGain ?? true)

  const readyPhones = useMemo(() => devices?.devices.filter((device) => device.state === "device") ?? [], [devices])
  const activeSerial = readyPhones.find((device) => device.serial === serial)?.serial ?? (readyPhones.length === 1 ? readyPhones[0].serial : undefined)
  const phoneReady = Boolean(activeSerial) && Boolean(devices?.scrcpy.available)
  const target = useMemo(() => (phoneReady && activeSerial ? { source, serial: activeSerial } : undefined), [phoneReady, activeSerial, source])

  const { refresh: refreshSessions } = sessions
  const onRecorded = useCallback(() => void refreshSessions(), [refreshSessions])
  const capture = useCapture(target, autoGain, onRecorded)

  useEffect(() => {
    savePreferences({ source, serial: activeSerial, autoGain })
  }, [source, activeSerial, autoGain])

  const { recording } = capture
  useEffect(() => {
    void refreshSessions()
  }, [recording, refreshSessions])

  const canStart = phoneReady
  const kilobytesPerSecond = capture.stats.bytesPerSec / 1000
  const experimental = source === ORDINARY_CALL

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-5xl flex-col gap-3 px-4 py-4">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-base font-semibold tracking-tight">电话助手</h1>
        <span className="text-xs text-muted-foreground">只录对方的声音</span>
      </header>

      <PhoneStatus devices={devices} loading={loading} fetchError={fetchError} serial={activeSerial} onSerialChange={setSerial} onRefresh={refresh} />

      <div className="grid gap-3 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <section className="flex flex-col gap-4 rounded-xl border bg-card p-4">
          <StatusPanel phase={capture.phase} speaking={capture.speaking} phoneConnected={phoneReady} />

          <div className="flex items-center gap-3">
            {recording ? (
              <Button variant="destructive" size="lg" className="h-12 flex-1 text-base" onClick={capture.stop}>
                <Square data-icon="inline-start" aria-hidden />
                停止
              </Button>
            ) : (
              <Button size="lg" className="h-12 flex-1 text-base" onClick={capture.begin} disabled={!canStart}>
                <Play data-icon="inline-start" aria-hidden />
                开始
              </Button>
            )}
            {!recording && capture.phase === "ready" && (
              <Badge variant="secondary" className="gap-1">
                <Check className="size-3" aria-hidden />
                已就绪
              </Badge>
            )}
            {!recording && capture.phase === "warming" && <span className="text-xs text-muted-foreground">准备中…</span>}
          </div>

          <div className="flex flex-col gap-2 text-sm">
            <label className="flex items-center justify-between gap-3">
              <span>自动放大</span>
              <Switch checked={autoGain} onCheckedChange={setAutoGain} />
            </label>
            <label className="flex items-center justify-between gap-3">
              <span>
                监听
                <span className="ml-1.5 text-xs text-muted-foreground">在这台电脑上播放对方的声音</span>
              </span>
              <Switch checked={capture.monitoring} onCheckedChange={(checked) => void capture.setMonitoring(checked)} />
            </label>
            {capture.monitorError && <p className="text-xs text-destructive">无法开启监听：{capture.monitorError}</p>}
          </div>

          <details className="text-sm" open={experimental || undefined}>
            <summary className="cursor-pointer text-muted-foreground">设置</summary>
            <div className="mt-2 flex flex-col gap-1.5">
              <label className="flex items-center justify-between gap-3">
                <span>
                  实验：普通电话
                  <span className="ml-1.5 text-xs text-muted-foreground">未验证</span>
                </span>
                <Switch
                  checked={experimental}
                  disabled={recording}
                  onCheckedChange={(checked) => setSource(checked ? ORDINARY_CALL : PHONE_SOUND)}
                />
              </label>
              <p className="text-xs leading-snug text-muted-foreground">
                只录手机自带拨号打的电话，这台手机还没验证过；默认关闭时录的是「手机声音」（楽天 Link 等网络电话、手机里的视频，手机照常出声）。
              </p>
            </div>
          </details>
        </section>

        <section className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
          <LiveView meter={capture.meter} waveform={capture.waveform} levels={capture.levels} autoGain={autoGain} />

          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-5">
            <Stat label="已接收时长" value={formatClock(capture.stats.elapsedMs)} />
            <Stat label="速率" value={`${kilobytesPerSecond.toFixed(1)} kB/s`} note={`应为 ${EXPECTED_KILOBYTES_PER_SECOND}`} />
            <Stat label="断流次数" value={String(capture.stats.gaps)} note={capture.serverStats.stalls ? `后端 ${capture.serverStats.stalls}` : undefined} />
            <Stat label="重连次数" value={String(capture.serverStats.reconnects)} />
            <Stat label="启动用时" value={capture.startLatencyMs === undefined ? "—" : `${capture.startLatencyMs} ms`} />
          </dl>
          <p className="text-xs text-muted-foreground">累计 {formatKilobytes(capture.stats.totalBytes)}</p>

          {capture.error && (
            <div role="alert" className="flex flex-col gap-1 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
              <div className="flex items-start gap-2 font-medium text-destructive">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{capture.error.message}</span>
              </div>
              {capture.error.details.length > 0 && (
                <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs text-foreground/80">{capture.error.details.join("\n")}</pre>
              )}
            </div>
          )}

          {capture.logLines.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">设备与后端日志（{capture.logLines.length} 行）</summary>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-2 font-mono">{capture.logLines.join("\n")}</pre>
            </details>
          )}
        </section>
      </div>

      <section className="rounded-xl border bg-card p-4">
        <SessionsList sessions={sessions.sessions} error={sessions.error} onDelete={sessions.remove} />
      </section>
    </div>
  )
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">
        {value}
        {note && <span className="ml-1 font-normal text-muted-foreground">（{note}）</span>}
      </dd>
    </div>
  )
}
