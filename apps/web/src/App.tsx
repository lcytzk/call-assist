import type { SourceId } from "@api/types"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Switch } from "@workspace/ui/components/switch"
import { cn } from "@workspace/ui/lib/utils"
import { Check, Play, Settings } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { CallBar } from "@/components/call-bar"
import { CallContext } from "@/components/call-context"
import { ConversationPanel } from "@/components/conversation-panel"
import { CaptureErrorAlert, MetersCard } from "@/components/meters-card"
import { PhoneStatus } from "@/components/phone-status"
import { PrepCard } from "@/components/prep-card"
import { SettingsPage } from "@/components/settings-page"
import { SessionsList } from "@/components/sessions-list"
import { StatusPanel } from "@/components/status-panel"
import { useCapture } from "@/hooks/use-capture"
import { useDevices } from "@/hooks/use-devices"
import { usePathname } from "@/hooks/use-pathname"
import { useProviders } from "@/hooks/use-providers"
import { useSessions } from "@/hooks/use-sessions"
import { ConversationHost } from "@/lib/conversation-host"
import { applyLatencyDefaults } from "@/lib/os-model"
import { savedPrep } from "@/lib/prep"
import { loadPreferences, parseKeyterms, savedReplyPauseMs, savedSource, savePreferences } from "@/lib/preferences"
import type { ReplyProvider } from "@/lib/reply-client"
import { useKeyChecks } from "@/lib/key-check-store"
import { type Health, recognitionHealth, replyHealth } from "@/lib/health"
import { MODEL_USE_LABEL, modelUse } from "@/lib/model-use"
import { defaultRecognizer, effectiveMicMode, recognizerById, type RecognizerId, resolveRecognize, resolveRecognizer, suppliesChinese } from "@/lib/recognizers"
import { replyProviderLabel } from "@/lib/reply-providers"
import { ORDINARY_CALL, PHONE_SOUND } from "@/lib/sources"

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
  const [replyPauseMs, setReplyPauseMs] = useState(() => savedReplyPauseMs(loadPreferences()))
  const [micEnabled, setMicEnabled] = useState(() => loadPreferences().micEnabled ?? true)
  const [micDeviceId, setMicDeviceId] = useState(() => loadPreferences().micDeviceId)
  const [micGate, setMicGate] = useState(() => loadPreferences().micGate ?? false)
  const [otherGate, setOtherGate] = useState(() => loadPreferences().otherGate ?? false)
  const [micMode, setMicMode] = useState<"realtime" | "utterance">(() => (loadPreferences().micMode === "utterance" ? "utterance" : "realtime"))
  const providers = useProviders()
  const recognizer = recognizerById(recognizerChoice ?? defaultRecognizer(providers.configured))
  const providerTranslates = recognize && suppliesChinese(recognizer, translate)
  const usedMicMode = effectiveMicMode(micMode, recognizer)
  const micActive = micEnabled && recognize
  const micSettings = useMemo(() => ({ enabled: micActive, deviceId: micDeviceId }), [micActive, micDeviceId])
  const currentModelUse = modelUse({ suggestReply, translateByModel, providerTranslates })

  const [host] = useState(() => new ConversationHost(savedPrep(loadPreferences().prep)))
  const { prep } = useSyncExternalStore(host.topicTidy.subscribe, host.topicTidy.getSnapshot)
  const { conversation } = host
  const keyterms = useMemo(() => parseKeyterms(keytermsText), [keytermsText])
  const topicRef = useRef(topic)
  useEffect(() => {
    topicRef.current = topic
    host.configure({ topic, keyterms, difficulty, replyPauseMs, suggestReply, translateByModel, providerTranslates }, { provider: replyProvider, deepseekModel })
  }, [host, topic, keyterms, difficulty, replyPauseMs, suggestReply, translateByModel, providerTranslates, replyProvider, deepseekModel])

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
      mic: micActive,
      micGate,
      otherGate,
      micMode: usedMicMode === "utterance" ? ("utterance" as const) : undefined,
    }),
    [keyterms, recognize, recognizer.id, providerTranslates, micActive, micGate, otherGate, usedMicMode],
  )
  const { refresh: refreshSessions } = sessions
  const onRecorded = useCallback(() => void refreshSessions(), [refreshSessions])
  const capture = useCapture(target, autoGain, onRecorded, conversation, getBeginConfig, micSettings)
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
      prep,
      keyterms: keytermsText,
      replyProvider,
      deepseekModel,
      difficulty,
      replyPauseMs,
      micEnabled,
      micDeviceId,
      micGate,
      otherGate,
      micMode,
    })
  }, [source, activeSerial, autoGain, recognizerChoice, recognize, suggestReply, translateByModel, translate, topic, prep, keytermsText, replyProvider, deepseekModel, difficulty, replyPauseMs, micEnabled, micDeviceId, micGate, otherGate, micMode])

  const { recording, sendTopic } = capture
  useEffect(() => {
    if (!recording) return
    const timer = setTimeout(() => sendTopic(topic), TOPIC_SYNC_DELAY_MS)
    return () => clearTimeout(timer)
  }, [recording, topic, sendTopic])
  useEffect(() => {
    void refreshSessions()
  }, [recording, refreshSessions])
  useEffect(() => {
    if (recording) window.scrollTo({ top: 0, behavior: "smooth" })
  }, [recording])

  const canStart = phoneReady
  const [detailsOpen, setDetailsOpen] = useState(false)
  const showDetails = !recording || detailsOpen
  const [topicEditing, setTopicEditing] = useState(false)
  const tidyPhase = useSyncExternalStore(host.topicTidy.subscribe, host.topicTidy.getSnapshot).phase.name
  const compactCall = recording && !detailsOpen && !topicEditing && tidyPhase === "idle"
  const begin = () => {
    setDetailsOpen(false)
    setTopicEditing(false)
    capture.begin()
  }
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
          replyPauseMs={replyPauseMs}
          onReplyPauseMsChange={setReplyPauseMs}
          micEnabled={micEnabled}
          onMicEnabledChange={setMicEnabled}
          micGate={micGate}
          onMicGateChange={setMicGate}
          micMode={micMode}
          onMicModeChange={setMicMode}
          otherGate={otherGate}
          onOtherGateChange={setOtherGate}
          micDeviceId={micDeviceId}
          onMicDeviceIdChange={setMicDeviceId}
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
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-2 px-3 py-2">
          <div className={cn("flex flex-col gap-2", compactCall && "h-[max(34rem,calc(100svh-1rem))]")}>
            <header className="flex flex-wrap items-center gap-x-4 gap-y-0">
              <h1 className="text-base font-semibold tracking-tight">电话助手</h1>
              <StatusLine
                recognition={recognize ? { label: recognizer.shortName, health: recognitionHealth(recognizer, providers.configured, keyChecks) } : undefined}
                model={
                  currentModelUse === "none"
                    ? undefined
                    : { label: replyProviderLabel(replyProvider), use: MODEL_USE_LABEL[currentModelUse], health: replyHealth(replyProvider, providers.configured, snapshot, keyChecks) }
                }
                onOpenSettings={openSettings}
              />
              <span className="ml-auto text-xs text-muted-foreground sm:order-last">只录对方的声音</span>
              <Button variant="ghost" size="icon" className="sm:order-last" aria-label="设置" onClick={openSettings}>
                <Settings aria-hidden />
              </Button>
            </header>

            <PhoneStatus devices={devices} loading={loading} fetchError={fetchError} serial={activeSerial} onSerialChange={setSerial} onRefresh={refresh} />

            {recording && (
              <CallBar
                phase={capture.phase}
                speaking={capture.speaking}
                elapsedMs={capture.stats.elapsedMs}
                meter={capture.meter}
                suggestReply={suggestReply}
                onSuggestReplyChange={setSuggestReply}
                expanded={detailsOpen}
                onToggleExpanded={() => setDetailsOpen((open) => !open)}
                onStop={capture.stop}
              />
            )}

            <CaptureErrorAlert error={capture.error} />

            {showDetails && (
              <>
                <section className="flex flex-col gap-2 rounded-xl border bg-card p-3">
                  <StatusPanel phase={capture.phase} speaking={capture.speaking} phoneConnected={phoneReady} />

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-5">
                    {!recording && (
                      <div className="flex items-center gap-3 sm:w-56 sm:shrink-0">
                        <Button size="lg" className="h-10 flex-1 text-base" onClick={begin} disabled={!canStart}>
                          <Play data-icon="inline-start" aria-hidden />
                          开始
                        </Button>
                        {capture.phase === "ready" && (
                          <Badge variant="secondary" className="gap-1">
                            <Check className="size-3" aria-hidden />
                            已就绪
                          </Badge>
                        )}
                        {capture.phase === "warming" && <span className="text-xs text-muted-foreground">准备中…</span>}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                      <label className="flex min-h-8 items-center gap-2">
                        <span>识别</span>
                        <Switch checked={recognize} disabled={recording} onCheckedChange={setRecognize} />
                      </label>
                      <label className="flex min-h-8 items-center gap-2">
                        <span>建议回复</span>
                        <Switch checked={suggestReply} onCheckedChange={setSuggestReply} />
                      </label>
                      <label className="flex min-h-8 items-center gap-2">
                        <span>自动放大</span>
                        <Switch checked={autoGain} onCheckedChange={setAutoGain} />
                      </label>
                      <label className="flex min-h-8 items-center gap-2">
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

                <MetersCard capture={capture} autoGain={autoGain} />
              </>
            )}

            <ConversationPanel
              snapshot={snapshot}
              conversation={conversation}
              suggestReply={suggestReply}
              manualInput={!recognize}
              mic={{ enabled: micActive, state: capture.micState, level: capture.micLevel }}
              docked={compactCall}
              className={compactCall ? "flex-1" : "min-h-[max(34rem,calc(100svh-5rem))]"}
              context={
                <div className="flex flex-col gap-2">
                  <CallContext
                    editing={topicEditing}
                    onEditingChange={setTopicEditing}
                    topic={topic}
                    onTopicChange={setTopic}
                    topicPlaceholder={TOPIC_PLACEHOLDER}
                    keytermsText={keytermsText}
                    onKeytermsChange={setKeytermsText}
                    recording={recording}
                    recognizer={recognize ? recognizer.id : undefined}
                    tidy={host.topicTidy}
                  />
                  <PrepCard prep={prep} recording={recording} onClear={() => host.topicTidy.clearPrep()} />
                </div>
              }
            />
          </div>

          <section className="rounded-xl border bg-card p-3">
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
    <p className="order-last flex w-full flex-wrap items-center gap-x-4 text-xs text-muted-foreground sm:order-none sm:w-auto">
      <span>
        识别：{recognition ? recognition.label : "已关"}
        {recognition && <HealthText health={recognition.health} />}
      </span>
      <span>
        模型：{model ? model.label : "未使用"}
        {model?.use && <span> · {model.use}</span>}
        {model && <HealthText health={model.health} />}
      </span>
      <button type="button" onClick={onOpenSettings} className="py-1 text-primary underline-offset-4 hover:underline">
        去设置
      </button>
    </p>
  )
}
