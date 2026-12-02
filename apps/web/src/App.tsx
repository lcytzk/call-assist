import type { SourceId } from "@api/types"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Switch } from "@workspace/ui/components/switch"
import { Check, Play, Settings, Square, TriangleAlert } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { ConversationPanel } from "@/components/conversation-panel"
import { LiveView } from "@/components/live-view"
import { PhoneStatus } from "@/components/phone-status"
import { SettingsPage } from "@/components/settings-page"
import { SessionsList } from "@/components/sessions-list"
import { TopicField } from "@/components/topic-field"
import { StatusPanel } from "@/components/status-panel"
import { useCapture } from "@/hooks/use-capture"
import { useDevices } from "@/hooks/use-devices"
import { usePathname } from "@/hooks/use-pathname"
import { useProviders } from "@/hooks/use-providers"
import { useSessions } from "@/hooks/use-sessions"
import { formatClock, formatKilobytes } from "@/lib/format"
import { ConversationHost } from "@/lib/conversation-host"
import { FIELD_CLASS } from "@/lib/field-class"
import { applyLatencyDefaults } from "@/lib/os-model"
import { loadPreferences, parseKeyterms, savedSource, savePreferences } from "@/lib/preferences"
import type { ReplyProvider } from "@/lib/reply-client"
import { useKeyChecks } from "@/lib/key-check-store"
import { type Health, recognitionHealth, replyHealth } from "@/lib/health"
import { MODEL_USE_LABEL, modelUse } from "@/lib/model-use"
import { defaultRecognizer, recognizerById, type RecognizerId, resolveRecognize, resolveRecognizer, suppliesChinese } from "@/lib/recognizers"
import { replyProviderLabel } from "@/lib/reply-providers"
import { ORDINARY_CALL, PHONE_SOUND } from "@/lib/sources"

const EXPECTED_KILOBYTES_PER_SECOND = 96
const TOPIC_SYNC_DELAY_MS = 600
const TOPIC_PLACEHOLDER = "想预约明天晚上 7 点 2 个人，问需不需要订金，有没有包间"

export function App() {
  const { pathname, navigate, back } = usePathname()
  const onSettings = pathname === "/settings"
  const mainScrollY = useRef(0)
  const { devices, loading, fetchError, refresh } = useDevices()
  const sessions = useSessions()

  const [source, setSource] = useState<SourceId>(() => savedSource(loadPreferences()))
  const [serial, setSerial] = useState(() => loadPreferences().serial)
  const [autoGain, setAutoGain] = useState(() => loadPreferences().autoGain ?? true)

  const readyPhones = useMemo(() => devices?.devices.filter((device) => device.state === "device") ?? [], [devices])
  const activeSerial = readyPhones.find((device) => device.serial === serial)?.serial ?? (readyPhones.length === 1 ? readyPhones[0].serial : undefined)
  const phoneReady = Boolean(activeSerial) && Boolean(devices?.scrcpy.available)
  const target = useMemo(() => (phoneReady && activeSerial ? { source, serial: activeSerial } : undefined), [phoneReady, activeSerial, source])

  const [recognizerChoice, setRecognizerChoice] = useState<RecognizerId | undefined>(() => resolveRecognizer(loadPreferences()))
  const [recognize, setRecognize] = useState(() => resolveRecognize(loadPreferences()))
  const [suggestReply, setSuggestReply] = useState(() => loadPreferences().suggestReply ?? true)
  const [translateByModel, setTranslateByModel] = useState(() => loadPreferences().translateByModel ?? true)
  const [translate, setTranslate] = useState(() => loadPreferences().translate ?? false)
  const [topic, setTopic] = useState(() => loadPreferences().topic ?? "")
  const [keytermsText, setKeytermsText] = useState(() => loadPreferences().keyterms ?? "")
  const [replyProvider, setReplyProvider] = useState<ReplyProvider>(() => (loadPreferences().replyProvider === "claude-os" ? "claude-os" : "deepseek"))
  const [deepseekModel, setDeepseekModel] = useState(() => loadPreferences().deepseekModel ?? "")
  const [difficulty, setDifficulty] = useState<"n5" | "n4">(() => (loadPreferences().difficulty === "n4" ? "n4" : "n5"))
  const providers = useProviders()
  const recognizer = recognizerById(recognizerChoice ?? defaultRecognizer(providers.configured))
  const providerTranslates = recognize && suppliesChinese(recognizer, translate)
  const currentModelUse = modelUse({ suggestReply, translateByModel, providerTranslates })

  const [host] = useState(() => new ConversationHost())
  const { conversation } = host
  const keyterms = useMemo(() => parseKeyterms(keytermsText), [keytermsText])
  const topicRef = useRef(topic)
  useEffect(() => {
    topicRef.current = topic
    host.configure({ topic, keyterms, difficulty, suggestReply, translateByModel, providerTranslates }, { provider: replyProvider, deepseekModel })
  }, [host, topic, keyterms, difficulty, suggestReply, translateByModel, providerTranslates, replyProvider, deepseekModel])

  const snapshot = useSyncExternalStore(conversation.subscribe, conversation.getSnapshot)

  useEffect(() => {
    if (replyProvider === "claude-os") void applyLatencyDefaults()
  }, [replyProvider])

  const getBeginConfig = useCallback(
    () => ({
      topic: topicRef.current,
      keyterms,
      provider: recognize ? recognizer.id : undefined,
      translate: providerTranslates,
    }),
    [keyterms, recognize, recognizer.id, providerTranslates],
  )
  const { refresh: refreshSessions } = sessions
  const onRecorded = useCallback(() => void refreshSessions(), [refreshSessions])
  const capture = useCapture(target, autoGain, onRecorded, conversation, getBeginConfig)
  const { sendEntry } = capture
  useEffect(() => {
    host.attachSender(sendEntry)
  }, [host, sendEntry])

  useEffect(() => {
    savePreferences({
      source,
      serial: activeSerial,
      autoGain,
      recognizer: recognizerChoice,
      recognize,
      suggestReply,
      translateByModel,
      translate,
      topic,
      keyterms: keytermsText,
      replyProvider,
      deepseekModel,
      difficulty,
    })
  }, [source, activeSerial, autoGain, recognizerChoice, recognize, suggestReply, translateByModel, translate, topic, keytermsText, replyProvider, deepseekModel, difficulty])

  const { recording, sendTopic } = capture
  useEffect(() => {
    if (!recording) return
    const timer = setTimeout(() => sendTopic(topic), TOPIC_SYNC_DELAY_MS)
    return () => clearTimeout(timer)
  }, [recording, topic, sendTopic])
  useEffect(() => {
    void refreshSessions()
  }, [recording, refreshSessions])

  const canStart = phoneReady
  const kilobytesPerSecond = capture.stats.bytesPerSec / 1000
  const keyChecks = useKeyChecks()

  const openSettings = () => {
    mainScrollY.current = window.scrollY
    navigate("/settings")
  }
  useEffect(() => {
    window.scrollTo(0, onSettings ? 0 : mainScrollY.current)
  }, [onSettings])

  return (
    <>
      {onSettings && (
        <SettingsPage
          recognizer={recognizer.id}
          onRecognizerChange={setRecognizerChoice}
          translate={translate}
          onTranslateChange={setTranslate}
          translateByModel={translateByModel}
          onTranslateByModelChange={setTranslateByModel}
          suggestReply={suggestReply}
          onSuggestReplyChange={setSuggestReply}
          providerTranslates={providerTranslates}
          replyProvider={replyProvider}
          onReplyProviderChange={setReplyProvider}
          deepseekModel={deepseekModel}
          onDeepseekModelChange={setDeepseekModel}
          difficulty={difficulty}
          onDifficultyChange={setDifficulty}
          ordinaryCall={source === ORDINARY_CALL}
          onOrdinaryCallChange={(enabled) => setSource(enabled ? ORDINARY_CALL : PHONE_SOUND)}
          recording={recording}
          configured={providers.configured}
          recognizerInfo={providers.stt.find((provider) => provider.id === recognizer.id)}
          reply={providers.reply}
          statusError={providers.error}
          replyHealth={replyHealth(replyProvider, providers.configured, snapshot, keyChecks)}
          keyChecks={keyChecks}
          onKeySaved={() => void providers.refresh()}
          onBack={() => back("/")}
        />
      )}
      <div hidden={onSettings}>
        <div className="mx-auto flex min-h-svh w-full max-w-6xl flex-col gap-3 px-4 py-4">
          <header className="flex items-center justify-between gap-3">
            <h1 className="text-base font-semibold tracking-tight">电话助手</h1>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">只录对方的声音</span>
              <Button variant="ghost" size="icon" aria-label="设置" onClick={openSettings}>
                <Settings aria-hidden />
              </Button>
            </div>
          </header>

          <StatusLine
            recognition={recognize ? { label: recognizer.shortName, health: recognitionHealth(recognizer, providers.configured, keyChecks) } : undefined}
            model={
              currentModelUse === "none"
                ? undefined
                : { label: replyProviderLabel(replyProvider), use: MODEL_USE_LABEL[currentModelUse], health: replyHealth(replyProvider, providers.configured, snapshot, keyChecks) }
            }
            onOpenSettings={openSettings}
          />

          <PhoneStatus devices={devices} loading={loading} fetchError={fetchError} serial={activeSerial} onSerialChange={setSerial} onRefresh={refresh} />

          <div className="flex flex-col gap-3">
            <section className="flex flex-col gap-4 rounded-xl border bg-card p-4">
              <StatusPanel phase={capture.phase} speaking={capture.speaking} phoneConnected={phoneReady} />

              <div className="flex flex-col gap-1.5">
                <TopicField value={topic} onChange={setTopic} placeholder={TOPIC_PLACEHOLDER} recording={recording} />
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-muted-foreground">关键词（可选）</span>
                  <input
                    value={keytermsText}
                    onChange={(event) => setKeytermsText(event.target.value)}
                    placeholder="店名、商品名，用逗号分隔"
                    className={FIELD_CLASS}
                  />
                </label>
              </div>

              <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-6">
                <div className="flex items-center gap-3 md:w-64 md:shrink-0">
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

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                  <label className="flex items-center gap-2">
                    <span>识别</span>
                    <Switch checked={recognize} disabled={recording} onCheckedChange={setRecognize} />
                  </label>
                  <label className="flex items-center gap-2">
                    <span>建议回复</span>
                    <Switch checked={suggestReply} onCheckedChange={setSuggestReply} />
                  </label>
                  <label className="flex items-center gap-2">
                    <span>自动放大</span>
                    <Switch checked={autoGain} onCheckedChange={setAutoGain} />
                  </label>
                  <label className="flex items-center gap-2">
                    <span>
                      监听
                      <span className="ml-1.5 hidden text-xs text-muted-foreground sm:inline">在这台电脑上播放对方的声音</span>
                    </span>
                    <Switch checked={capture.monitoring} onCheckedChange={(checked) => void capture.setMonitoring(checked)} />
                  </label>
                  {capture.monitorError && <p className="w-full text-xs text-destructive">无法开启监听：{capture.monitorError}</p>}
                </div>
              </div>
            </section>

            <section className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
              <LiveView meter={capture.meter} waveform={capture.waveform} levels={capture.levels} autoGain={autoGain} />

              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-5">
                <Stat label="已接收时长" value={formatClock(capture.stats.elapsedMs)} />
                <Stat label="速率" value={`${kilobytesPerSecond.toFixed(1)} kB/s`} note={`应为 ${EXPECTED_KILOBYTES_PER_SECOND}`} />
                <Stat
                  label="断流次数"
                  value={String(capture.stats.gaps)}
                  note={capture.serverStats.stalls ? `后端 ${capture.serverStats.stalls}` : undefined}
                />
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
                    <pre className="overflow-x-auto font-mono text-xs break-words whitespace-pre-wrap text-foreground/80">
                      {capture.error.details.join("\n")}
                    </pre>
                  )}
                </div>
              )}

              {capture.logLines.length > 0 && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground">设备与后端日志（{capture.logLines.length} 行）</summary>
                  <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-muted/50 p-2 font-mono break-words whitespace-pre-wrap">
                    {capture.logLines.join("\n")}
                  </pre>
                </details>
              )}
            </section>
          </div>

          <ConversationPanel snapshot={snapshot} conversation={conversation} suggestReply={suggestReply} manualInput={!recognize} />

          <section className="rounded-xl border bg-card p-4">
            <SessionsList sessions={sessions.sessions} error={sessions.error} onDelete={sessions.remove} />
          </section>
        </div>
      </div>
    </>
  )
}

interface StatusPart {
  label: string
  health: Health
  use?: string
}

function HealthText({ health }: { health: Health }) {
  return (
    <>
      {health.kind === "ok" && <span className="text-emerald-600 dark:text-emerald-400"> · 可用</span>}
      {health.kind === "missing" && <span> · 未配置 {health.names.join("、")}</span>}
      {health.kind === "error" && <span className="text-destructive"> · 错误：{health.message}</span>}
    </>
  )
}

function StatusLine({ recognition, model, onOpenSettings }: { recognition?: StatusPart; model?: StatusPart; onOpenSettings: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
      <span>
        识别：{recognition ? recognition.label : "已关"}
        {recognition && <HealthText health={recognition.health} />}
      </span>
      <span>
        模型：{model ? model.label : "未使用"}
        {model?.use && <span> · {model.use}</span>}
        {model && <HealthText health={model.health} />}
      </span>
      <button type="button" onClick={onOpenSettings} className="text-primary underline-offset-4 hover:underline">
        去设置
      </button>
    </p>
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
