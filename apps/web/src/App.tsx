import { SOURCE_IDS, type SourceId } from "@api/types"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Switch } from "@workspace/ui/components/switch"
import { Play, Square, TriangleAlert } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { LiveView } from "@/components/live-view"
import { PhoneStatus } from "@/components/phone-status"
import { Recordings } from "@/components/recordings"
import { SourcePanel } from "@/components/source-panel"
import { useCapture } from "@/hooks/use-capture"
import { useDevices } from "@/hooks/use-devices"
import { useMicDevices } from "@/hooks/use-mic-devices"
import { formatClock, formatKilobytes } from "@/lib/format"
import { loadPreferences, savePreferences } from "@/lib/preferences"
import { SOURCES } from "@/lib/sources"

const EXPECTED_KILOBYTES_PER_SECOND = 96

function initialSource(): SourceId {
  const saved = loadPreferences().source
  return (SOURCE_IDS as readonly string[]).includes(saved ?? "") ? (saved as SourceId) : "test-tone"
}

export function App() {
  const { devices, loading, fetchError, refresh } = useDevices()
  const { mics, labelsHidden, grantAccess } = useMicDevices()
  const capture = useCapture()

  const [source, setSource] = useState<SourceId>(initialSource)
  const [serial, setSerial] = useState(() => loadPreferences().serial)
  const [micDeviceId, setMicDeviceId] = useState(() => loadPreferences().micDeviceId)
  const [micGrantError, setMicGrantError] = useState<string>()

  const readyPhones = useMemo(() => devices?.devices.filter((device) => device.state === "device") ?? [], [devices])
  const activeSerial = readyPhones.find((device) => device.serial === serial)?.serial ?? readyPhones[0]?.serial
  const needsPhone = SOURCES.find((info) => info.id === source)?.needsPhone ?? false
  const phoneReady = Boolean(activeSerial) && Boolean(devices?.scrcpy.available)
  const busy = capture.state !== "idle"
  const canStart = !busy && (!needsPhone || phoneReady)

  useEffect(() => {
    savePreferences({ source, serial: activeSerial, micDeviceId })
  }, [source, activeSerial, micDeviceId])

  const grantMic = async () => {
    setMicGrantError(undefined)
    try {
      await grantAccess()
    } catch (error) {
      setMicGrantError(error instanceof Error ? `${error.name}: ${error.message}` : String(error))
    }
  }

  const start = () =>
    capture.start({
      source,
      serial: activeSerial,
      micDeviceId: micDeviceId && micDeviceId !== "default" ? micDeviceId : undefined,
    })

  const kilobytesPerSecond = capture.stats.bytesPerSec / 1000

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-6xl flex-col gap-3 px-4 py-4">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-base font-semibold tracking-tight">电话助手</h1>
        <span className="text-xs text-muted-foreground">对方声音采集</span>
      </header>

      <PhoneStatus
        devices={devices}
        loading={loading}
        fetchError={fetchError}
        serial={activeSerial}
        onSerialChange={setSerial}
        onRefresh={refresh}
      />

      <div className="grid gap-3 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <section className="flex flex-col gap-2 rounded-xl border bg-card p-3">
          <h2 className="px-1 text-sm font-medium">对方声音来源</h2>
          <SourcePanel
            source={source}
            onSourceChange={setSource}
            disabled={busy}
            phoneReady={phoneReady}
            mics={mics}
            micDeviceId={micDeviceId}
            onMicChange={setMicDeviceId}
            micLabelsHidden={labelsHidden}
            onGrantMic={grantMic}
            micGrantError={micGrantError}
          />
          {busy ? (
            <Button variant="destructive" size="lg" onClick={capture.stop}>
              <Square data-icon="inline-start" aria-hidden />
              停止
            </Button>
          ) : (
            <Button size="lg" onClick={start} disabled={!canStart}>
              <Play data-icon="inline-start" aria-hidden />
              开始
            </Button>
          )}
          {!busy && needsPhone && !phoneReady && <p className="px-1 text-xs text-muted-foreground">这个来源需要一台已授权的手机。</p>}
        </section>

        <div className="flex min-w-0 flex-col gap-3">
          <section className="flex flex-col gap-3 rounded-xl border bg-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-medium">实时</h2>
                <Badge variant={capture.state === "streaming" ? "default" : "secondary"}>
                  {capture.state === "streaming" ? (capture.stats.stalled ? "断流中" : "接收中") : capture.state === "starting" ? "正在连接…" : "未开始"}
                </Badge>
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                监听
                <Switch size="sm" checked={capture.monitoring} onCheckedChange={(checked) => void capture.setMonitoring(checked)} />
              </label>
            </div>
            {source === "mac-input" && capture.monitoring && (
              <p className="text-xs text-muted-foreground">监听 Mac 输入设备时请戴耳机，否则扬声器的声音会被再次录进去。</p>
            )}
            {capture.monitorError && <p className="text-xs text-destructive">无法开启监听：{capture.monitorError}</p>}

            <LiveView meter={capture.meter} waveform={capture.waveform} />

            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
              <Stat label="已接收时长" value={formatClock(capture.stats.elapsedMs)} />
              <Stat
                label="速率"
                value={`${kilobytesPerSecond.toFixed(1)} kB/s`}
                note={`应为 ${EXPECTED_KILOBYTES_PER_SECOND}`}
              />
              <Stat label="断流次数" value={String(capture.stats.gaps)} note={capture.serverStalls ? `后端 ${capture.serverStalls}` : undefined} />
              <Stat label="累计" value={formatKilobytes(capture.stats.totalBytes)} />
            </dl>

            {capture.error && (
              <div role="alert" className="flex flex-col gap-1 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
                <div className="flex items-start gap-2 font-medium text-destructive">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{capture.error.message}</span>
                </div>
                {capture.error.details.length > 0 && (
                  <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs text-foreground/80">
                    {capture.error.details.join("\n")}
                  </pre>
                )}
              </div>
            )}

            {capture.logLines.length > 0 && (
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">设备与后端日志（{capture.logLines.length} 行）</summary>
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-2 font-mono">
                  {capture.logLines.join("\n")}
                </pre>
              </details>
            )}
          </section>

          <section className="rounded-xl border bg-card p-3">
            <Recordings recordings={capture.recordings} canSave={capture.state !== "idle" || capture.stats.totalBytes > 0} onSave={capture.saveRecent} />
          </section>
        </div>
      </div>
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
