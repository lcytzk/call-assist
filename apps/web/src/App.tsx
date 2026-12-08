import type { SourceId } from "@api/types"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { CallContext } from "@/components/call-context"
import { CallHeader, PinnedBar, StatusLine } from "@/components/call-header"
import { CallLayout } from "@/components/call-layout"
import { ConversationPanel } from "@/components/conversation-panel"
import { DetailsDialog } from "@/components/details-dialog"
import { CaptureErrorAlert } from "@/components/meters-card"
import { MacAppAlert, MacAppBadge } from "@/components/mac-status"
import { PhoneAlerts, PhoneBadge, PhoneLostNotice } from "@/components/phone-status"
import { OpeningCard } from "@/components/opening-card"
import { PhrasesCard, WordsCard } from "@/components/prep-card"
import { SwitchDock, SwitchPanelBody, SwitchSheet } from "@/components/switch-panel"
import { RecordingsPage } from "@/components/recordings-page"
import { ReplyPanel } from "@/components/reply-panel"
import { SpeakCard } from "@/components/speak-card"
import { SettingsPage } from "@/components/settings-page"
import { useInjectionState } from "@/hooks/use-injection-state"
import { useCapture } from "@/hooks/use-capture"
import { useDesktop } from "@/hooks/use-desktop"
import { useDevices } from "@/hooks/use-devices"
import { usePhoneLossStop } from "@/hooks/use-phone-loss-stop"
import { useLocalAsr } from "@/hooks/use-local-asr"
import { useLocalMt } from "@/hooks/use-local-mt"
import { useMacApps, useVirtualMic } from "@/hooks/use-mac"
import { usePathname } from "@/hooks/use-pathname"
import { useProviders } from "@/hooks/use-providers"
import { useSessions } from "@/hooks/use-sessions"
import { useSpeak } from "@/hooks/use-speak"
import { ConversationHost } from "@/lib/conversation-host"
import { applyLatencyDefaults } from "@/lib/os-model"
import { savedOpening, savedPrep } from "@/lib/prep"
import { loadPreferences, parseKeyterms, savedDockLayout, savedPinned, savedReplyPauseMs, savedSource, savedSwitchPanelOpen, savedTidyOriginal, savePreferences } from "@/lib/preferences"
import { loadDetail, localModelStatus, localTtsStatus, type LocalModelItem } from "@/lib/local-models"
import type { ReplyProvider } from "@/lib/reply-client"
import { useKeyChecks } from "@/lib/key-check-store"
import { healthStatus, localHealth, recognitionHealth, replyHealth } from "@/lib/health"
import { MODEL_USE_LABEL, modelUse } from "@/lib/model-use"
import { choiceKey, DEFAULT_RECOGNIZER, effectiveMicMode, parseChoice, recognizerById, type RecognizerId, resolveRecognize, resolveRecognizer, suppliesChinese, CHINESE_UNSUPPORTED, UTTERANCE_UNSUPPORTED } from "@/lib/recognizers"
import { replyProviderLabel } from "@/lib/reply-providers"
import { savedSpeakSettings } from "@/lib/speak-settings"
import { glossaryFromWords } from "@/lib/plamo-speak"
import { cloudProvider, savedSpeakModel, speakModelLabel } from "@/lib/speak-model"
import { savedReplyModes, typedMode as replyModeOf, withSpeakForMe, withSuggestReply } from "@/lib/reply-modes"
import { captureTarget, savedCallMode, speakOutputFor } from "@/lib/call-mode"
import { macAppStatus } from "@/lib/mac-app-status"
import { macAppName, resolveMacApp } from "@/lib/mac-apps"
import { ORDINARY_CALL, PHONE_SOUND } from "@/lib/sources"

const TOPIC_SYNC_DELAY_MS = 600
const TOPIC_PLACEHOLDER = "想预约明天晚上 7 点 2 个人，问需不需要订金，有没有包间"

export function App() {
  const { pathname, navigate, back } = usePathname()
  const onSettings = pathname === "/settings"
  const onRecordings = pathname === "/recordings"
  const [callMode, setCallMode] = useState(() => savedCallMode(loadPreferences()))
  const [switchPanelOpen, setSwitchPanelOpen] = useState(() => savedSwitchPanelOpen(loadPreferences()))
  const onMac = callMode === "mac"
  const { devices, loading, fetchError, refresh } = useDevices(!onMac)
  const sessions = useSessions()

  const [source, setSource] = useState<SourceId>(() => savedSource(loadPreferences()))
  const [serial, setSerial] = useState(() => loadPreferences().serial)
  const [autoGain, setAutoGain] = useState(() => loadPreferences().autoGain ?? true)
  const [detailedWaveform, setDetailedWaveform] = useState(() => loadPreferences().detailedWaveform === true)

  const readyPhones = useMemo(() => devices?.devices.filter((device) => device.state === "device") ?? [], [devices])
  const activeSerial = readyPhones.find((device) => device.serial === serial)?.serial ?? (readyPhones.length === 1 ? readyPhones[0].serial : undefined)
  const phoneReady = Boolean(activeSerial) && Boolean(devices?.scrcpy.available)
  const [macAppChoice, setMacAppChoice] = useState(() => loadPreferences().macApp)
  const [virtualMicChoice, setVirtualMicChoice] = useState(() => loadPreferences().virtualMic)
  const recordingRef = useRef(false)
  const macApps = useMacApps(onMac && switchPanelOpen, useCallback(() => recordingRef.current, []))
  const macApp = resolveMacApp(macAppChoice, macApps.apps, macApps.defaultPrefix)
  const phoneSerial = phoneReady ? activeSerial : undefined
  const target = useMemo(() => captureTarget({ mode: callMode, phoneSerial, phoneSource: source, macApp }), [callMode, phoneSerial, source, macApp])

  const [recognizerChoice, setRecognizerChoice] = useState<RecognizerId | undefined>(() => resolveRecognizer(loadPreferences()))
  const [recognize, setRecognize] = useState(() => resolveRecognize(loadPreferences()))
  const [replyModes, setReplyModes] = useState(() => savedReplyModes(loadPreferences()))
  const { suggestReply, speakForMe } = replyModes
  const [translateByModel, setTranslateByModel] = useState(() => loadPreferences().translateByModel ?? true)
  const [translator, setTranslator] = useState<"model" | "plamo">(() => (loadPreferences().translator === "plamo" ? "plamo" : "model"))
  const localTranslation = translator === "plamo"
  const [translate, setTranslate] = useState(() => loadPreferences().translate ?? false)
  const [topic, setTopic] = useState(() => loadPreferences().topic ?? "")
  const [keytermsText, setKeytermsText] = useState(() => loadPreferences().keyterms ?? "")
  const [replyProvider, setReplyProvider] = useState<ReplyProvider>(() => (loadPreferences().replyProvider === "claude-os" ? "claude-os" : "deepseek"))
  const [deepseekModel, setDeepseekModel] = useState(() => loadPreferences().deepseekModel ?? "")
  const [deepseekThinking, setDeepseekThinking] = useState(() => loadPreferences().deepseekThinking ?? "")
  const [difficulty, setDifficulty] = useState<"n5" | "n4">(() => (loadPreferences().difficulty === "n4" ? "n4" : "n5"))
  const [replyPauseMs, setReplyPauseMs] = useState(() => savedReplyPauseMs(loadPreferences()))
  const [micEnabled, setMicEnabled] = useState(() => loadPreferences().micEnabled ?? true)
  const [micDeviceId, setMicDeviceId] = useState(() => loadPreferences().micDeviceId)
  const [micGate, setMicGate] = useState(() => loadPreferences().micGate ?? false)
  const [otherGate, setOtherGate] = useState(() => loadPreferences().otherGate ?? false)
  const [muteMicWhileOther, setMuteMicWhileOther] = useState(() => loadPreferences().muteMicWhileOther ?? false)
  const [dropEchoLines, setDropEchoLines] = useState(() => loadPreferences().dropEchoLines ?? false)
  const [serialLocalChoice, setSerialLocal] = useState(() => loadPreferences().serialLocal ?? false)
  const [openingCollapsed, setOpeningCollapsed] = useState(() => loadPreferences().openingCollapsed === true)
  const [pinned, setPinned] = useState(() => savedPinned(loadPreferences()))
  const [dockLayout, setDockLayout] = useState(() => savedDockLayout(loadPreferences()))
  const [dockResetCount, setDockResetCount] = useState(0)
  const [otherDraft, setOtherDraft] = useState("")
  const [mineDraft, setMineDraft] = useState("")
  const [localModelsRequested, setLocalModelsRequested] = useState(false)
  const [micMode, setMicMode] = useState<"realtime" | "utterance">(() => (loadPreferences().micMode === "utterance" ? "utterance" : "realtime"))
  const [micMuted, setMicMuted] = useState(false)
  const [speakModel, setSpeakModel] = useState(() => savedSpeakModel(loadPreferences()))
  const [speakSettings, setSpeakSettings] = useState(() => savedSpeakSettings(loadPreferences()))
  const [micLanguageChoice, setMicLanguageChoice] = useState<"ja" | "zh">(() => (loadPreferences().micLanguage === "zh" ? "zh" : "ja"))
  const [switchSheetOpen, setSwitchSheetOpen] = useState(false)
  const virtualMic = useVirtualMic(onMac, recordingRef.current, virtualMicChoice, setVirtualMicChoice)
  const providers = useProviders()
  const recognizer = recognizerById(recognizerChoice ?? DEFAULT_RECOGNIZER)
  const providerTranslates = recognize && suppliesChinese(recognizer, translate)
  const localAsrWanted = recognize && recognizer.local === true
  const localMtWanted = localTranslation && translateByModel && !providerTranslates
  const speakLocalWanted = speakForMe && speakModel === "plamo"
  const localTtsWanted = speakForMe && speakSettings.synthesize
  const wantsLocalModels = localAsrWanted || localMtWanted || speakLocalWanted || localTtsWanted
  /** The 「内存」 button's request only means anything while the current settings still use a local model. */
  const localModelsLoaded = localModelsRequested && wantsLocalModels
  const speakBackend = useSpeak(speakForMe, speakSettings, onMac ? undefined : activeSerial, localModelsLoaded)
  const localAsr = useLocalAsr(localAsrWanted && localModelsLoaded)
  const usedMicMode = effectiveMicMode(micMode, recognizer)
  const micActive = micEnabled && recognize
  const micLanguage = speakForMe && recognizer.chinese ? micLanguageChoice : "ja"
  const micSettings = useMemo(() => ({ enabled: micActive, deviceId: micDeviceId }), [micActive, micDeviceId])
  const currentModelUse = modelUse({ suggestReply, translateByModel: translateByModel && !localTranslation, providerTranslates })

  const [host] = useState(() => new ConversationHost({ prep: savedPrep(loadPreferences().prep), opening: savedOpening(loadPreferences().opening), original: savedTidyOriginal(loadPreferences()) }))
  const { prep, opening, original: tidyOriginal } = useSyncExternalStore(host.topicTidy.subscribe, host.topicTidy.getSnapshot)
  const { conversation } = host
  const localMt = useLocalMt(host.translator, (localMtWanted || speakLocalWanted) && localModelsLoaded)
  const serialLocalAvailable = recognize && recognizer.local === true && localMtWanted
  const serialLocal = serialLocalChoice && serialLocalAvailable
  const keyterms = useMemo(() => parseKeyterms(keytermsText), [keytermsText])
  const topicRef = useRef(topic)
  useEffect(() => {
    topicRef.current = topic
    host.configure({ topic, keyterms, opening: opening?.sentences.map((sentence) => sentence.ja).join(""), difficulty, replyPauseMs, suggestReply, translateByModel, providerTranslates, localTranslation }, { provider: replyProvider, deepseekModel, deepseekThinking })
  }, [host, topic, keyterms, opening, difficulty, replyPauseMs, suggestReply, translateByModel, providerTranslates, localTranslation, replyProvider, deepseekModel, deepseekThinking])

  const snapshot = useSyncExternalStore(conversation.subscribe, conversation.getSnapshot)
  const speakSnapshot = useSyncExternalStore(host.speakFlow.subscribe, host.speakFlow.getSnapshot)
  const { synthesize, synthTiming, playTiming, autoTranslate, backTranslate, leadIn } = speakSettings
  const localModelItems = useMemo<LocalModelItem[]>(() => {
    const items: LocalModelItem[] = []
    if (localAsrWanted) items.push({ key: "asr", label: "本地识别", status: localModelStatus(localModelsLoaded, healthStatus(localHealth(localAsr.status))), detail: localModelsLoaded ? loadDetail(localAsr.status) : undefined })
    if (localMtWanted || speakLocalWanted) items.push({ key: "mt", label: "本地翻译 PLaMo", status: localModelStatus(localModelsLoaded, healthStatus(localHealth(localMt.status))), detail: localModelsLoaded ? loadDetail(localMt.status) : undefined })
    if (localTtsWanted) items.push({ key: "tts", label: "语音引擎", status: localTtsStatus(localModelsLoaded, speakBackend.status?.engine), detail: localModelsLoaded ? loadDetail(speakBackend.status?.engine) : undefined })
    return items
  }, [localAsrWanted, localMtWanted, speakLocalWanted, localTtsWanted, localModelsLoaded, localAsr.status, localMt.status, speakBackend.status?.engine])
  const output = speakOutputFor(callMode, speakSettings)
  useEffect(() => {
    host.configureSpeak({ enabled: speakForMe, output, synthesize, synthTiming, playTiming, autoTranslate, backTranslate, leadIn }, speakModel, speakSettings.plamo)
  }, [host, speakForMe, speakModel, speakSettings.plamo, output, synthesize, synthTiming, playTiming, autoTranslate, backTranslate, leadIn])

  const usesClaude = (suggestReply && replyProvider === "claude-os") || (speakForMe && speakModel === "claude")
  useEffect(() => {
    if (usesClaude) void applyLatencyDefaults()
  }, [usesClaude])

  const getBeginConfig = useCallback(
    () => ({
      topic: topicRef.current,
      keyterms,
      provider: recognize ? recognizer.id : undefined,
      translate: providerTranslates,
      mic: micActive,
      micGate,
      otherGate,
      muteMicWhileOther,
      dropEchoLines,
      serialLocal,
      micMode: usedMicMode === "utterance" ? ("utterance" as const) : undefined,
      micLanguage: micLanguage === "zh" ? ("zh" as const) : undefined,
    }),
    [micLanguage, keyterms, recognize, recognizer.id, providerTranslates, micActive, micGate, otherGate, muteMicWhileOther, dropEchoLines, serialLocal, usedMicMode],
  )
  const { refresh: refreshSessions } = sessions
  const onRecorded = useCallback(() => void refreshSessions(), [refreshSessions])
  const micToCallOn = speakForMe && !onMac && speakSettings.strategy === "keep-open"
  const micToCall = useMemo(() => ({ on: micToCallOn, muted: micMuted }), [micToCallOn, micMuted])
  const capture = useCapture(target, autoGain, onRecorded, conversation, getBeginConfig, micSettings, micToCall)
  const injection = useInjectionState(micToCallOn)
  const micCallBar = micToCallOn ? { muted: micMuted, onToggle: () => setMicMuted((muted) => !muted), injection } : undefined
  useEffect(() => {
    if (capture.recording) setMicMuted(false)
  }, [capture.recording])
  useEffect(() => {
    host.setMicInCall(micToCallOn && !micMuted)
  }, [host, micToCallOn, micMuted])
  const { sendEntry } = capture
  useEffect(() => {
    host.attachSender(sendEntry)
  }, [host, sendEntry])

  useEffect(() => {
    savePreferences({
      source,
      serial: activeSerial,
      callMode,
      macApp: macAppChoice,
      virtualMic: virtualMicChoice,
      autoGain,
      detailedWaveform,
      recognizer: recognizerChoice,
      recognize,
      suggestReply,
      translateByModel,
      translator,
      translate,
      topic,
      prep,
      opening,
      openingCollapsed,
      tidyOriginal,
      keyterms: keytermsText,
      replyProvider,
      deepseekModel,
      deepseekThinking,
      difficulty,
      replyPauseMs,
      micEnabled,
      micDeviceId,
      micGate,
      otherGate,
      muteMicWhileOther,
      dropEchoLines,
      serialLocal: serialLocalChoice,
      micMode,
      micLanguage: micLanguageChoice,
      conversationPinned: pinned,
      dockLayout,
      speakForMe,
      speakModel,
      speak: speakSettings,
      switchPanelOpen,
    })
  }, [callMode, macAppChoice, virtualMicChoice, speakForMe, speakModel, speakSettings, switchPanelOpen, source, activeSerial, autoGain, detailedWaveform, recognizerChoice, recognize, suggestReply, translateByModel, translator, translate, topic, prep, opening, openingCollapsed, tidyOriginal, keytermsText, replyProvider, deepseekModel, deepseekThinking, difficulty, replyPauseMs, micEnabled, micDeviceId, micGate, otherGate, muteMicWhileOther, dropEchoLines, serialLocalChoice, micMode, micLanguageChoice, pinned, dockLayout])

  const { recording, sendTopic } = capture
  const phoneLost = usePhoneLossStop({ recording, active: !onMac, devices, serial: activeSerial, stop: capture.stop })
  useEffect(() => {
    recordingRef.current = recording
  }, [recording])
  useEffect(() => {
    if (!recording) return
    const timer = setTimeout(() => sendTopic(topic), TOPIC_SYNC_DELAY_MS)
    return () => clearTimeout(timer)
  }, [recording, topic, sendTopic])
  useEffect(() => {
    void refreshSessions()
  }, [recording, refreshSessions])
  const canStart = onMac ? Boolean(macApp) : phoneReady
  const macStatus = macAppStatus({
    app: macApp,
    name: macAppName(macApps.apps, macApp),
    phase: capture.phase,
    error: capture.error?.message,
    awaitingPermission: capture.logLines.some((line) => line.includes("系统音频录制")),
  })
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [topicEditing, setTopicEditing] = useState(false)
  const desktop = useDesktop()
  const begin = () => {
    setTopicEditing(false)
    capture.begin()
  }
  const keyChecks = useKeyChecks()

  const recognitionPart = recognize ? { label: recognizer.shortName, health: recognitionHealth(recognizer, providers.configured, keyChecks, localAsr.status) } : undefined
  const modelPart =
    currentModelUse === "none"
      ? undefined
      : { label: replyProviderLabel(replyProvider), use: MODEL_USE_LABEL[currentModelUse], health: replyHealth(replyProvider, providers.configured, snapshot, keyChecks) }
  const translationPart = localMtWanted ? { label: "本地 PLaMo", health: localHealth(localMt.status) } : undefined
  const openSettings = () => navigate("/settings")

  const speakCard = speakForMe ? (
    <SpeakCard snapshot={speakSnapshot} flow={host.speakFlow} synthesize={synthesize} backTranslate={backTranslate} byMic={micActive && micLanguage === "zh"} modelLabel={speakModelLabel(speakModel)} micCall={micCallBar} className={desktop ? undefined : "max-h-[26svh] overflow-y-auto"} />
  ) : undefined
  const reply = suggestReply ? <ReplyPanel snapshot={snapshot} conversation={conversation} className={speakCard && !desktop ? "max-h-[14svh]" : undefined} /> : undefined
  const typedMode = replyModeOf(replyModes)
  const topicBlock = (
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
  )

  const recognitionState = recognizer.local === true ? localModelStatus(localModelsLoaded, healthStatus(recognitionHealth(recognizer, providers.configured, keyChecks, localAsr.status))) : healthStatus(recognitionHealth(recognizer, providers.configured, keyChecks, localAsr.status))
  const replyState = replyHealth(replyProvider, providers.configured, snapshot, keyChecks)
  const speakProvider = cloudProvider(speakModel)
  const speakModelStatus = speakProvider ? healthStatus(replyHealth(speakProvider, providers.configured, snapshot, keyChecks)) : localModelStatus(localModelsLoaded, healthStatus(localHealth(localMt.status)))
  const switchBody = (
    <SwitchPanelBody
      recording={recording}
      memory={{ loaded: localModelsLoaded, items: localModelItems, onLoadedChange: setLocalModelsRequested }}
      callMode={{
        mode: callMode,
        onModeChange: setCallMode,
        mac: { apps: macApps.apps, selected: macApp, onSelect: setMacAppChoice, onRefresh: () => void macApps.refresh(), loading: macApps.loading, error: macApps.error, status: macStatus },
      }}
      virtualMic={{
        devices: virtualMic.devices,
        error: virtualMic.devicesError,
        status: virtualMic.status,
        micUid: virtualMic.micUid,
        outUid: virtualMic.outUid,
        active: virtualMic.active,
        onMicChange: virtualMic.chooseMic,
        onOutChange: virtualMic.chooseOut,
        onActiveChange: (on) => void virtualMic.setActive(on),
        onRefresh: () => void virtualMic.refresh(),
      }}
      capture={{ autoGain, onAutoGainChange: setAutoGain, monitoring: capture.monitoring, onMonitoringChange: (on) => void capture.setMonitoring(on), detailedWaveform, onDetailedWaveformChange: setDetailedWaveform }}
      other={{
        recognize,
        onRecognizeChange: setRecognize,
        choice: choiceKey({ recognizer: recognizer.id, translate }),
        onChoiceChange: (key) => {
          const next = parseChoice(key, translate)
          setRecognizerChoice(next.recognizer)
          setTranslate(next.translate)
        },
        status: recognitionState,
        localRecognizer: recognizer.local === true,
        gate: otherGate,
        onGateChange: setOtherGate,
      }}
      mine={{
        enabled: micEnabled,
        onEnabledChange: setMicEnabled,
        mode: usedMicMode,
        onModeChange: setMicMode,
        localRecognizer: recognizer.local === true,
        utteranceUnsupported: !recognizer.utterance,
        utteranceUnsupportedHint: UTTERANCE_UNSUPPORTED,
        gate: micGate,
        onGateChange: setMicGate,
        muteWhileOther: muteMicWhileOther,
        onMuteWhileOtherChange: setMuteMicWhileOther,
        dropEcho: dropEchoLines,
        onDropEchoChange: setDropEchoLines,
        language: speakForMe ? { value: micLanguage, onChange: setMicLanguageChoice, unsupportedHint: recognizer.chinese ? undefined : CHINESE_UNSUPPORTED } : undefined,
      }}
      translation={{
        translates: translateByModel && !providerTranslates,
        onTranslatesChange: setTranslateByModel,
        providerTranslates,
        source: translator,
        onSourceChange: setTranslator,
        localStatus: localModelStatus(localModelsLoaded, healthStatus(localHealth(localMt.status))),
        serialLocal,
        serialLocalAvailable,
        onSerialLocalChange: setSerialLocal,
        replyModel: suggestReply ? undefined : { provider: replyProvider, onProviderChange: setReplyProvider, status: healthStatus(replyState) },
      }}
      replies={{
        suggestReply,
        onSuggestReplyChange: (on: boolean) => setReplyModes(withSuggestReply(on)),
        provider: replyProvider,
        onProviderChange: setReplyProvider,
        providerStatus: healthStatus(replyState),
        difficulty,
        onDifficultyChange: setDifficulty,
      }}
      speak={{ enabled: speakForMe, onEnabledChange: (on) => setReplyModes((modes) => withSpeakForMe(modes, on)), settings: speakSettings, onSettingsChange: setSpeakSettings, status: speakBackend.status, error: speakBackend.error, onStatus: speakBackend.setStatus, model: speakModel, onModelChange: setSpeakModel, modelStatus: speakModelStatus, glossaryCount: glossaryFromWords(prep?.words).length, micDeviceName: capture.micState.kind === "live" ? capture.micState.label : undefined }}
      experiments={{ ordinaryCall: source === ORDINARY_CALL, onOrdinaryCallChange: (on) => setSource(on ? ORDINARY_CALL : PHONE_SOUND) }}
    />
  )

  return (
    <>
      {onSettings && (
        <SettingsPage
          translator={translator}
          localMt={localMt.status}
          onLocalMtRetry={localMt.retry}
          replyProvider={replyProvider}
          deepseekModel={deepseekModel}
          onDeepseekModelChange={setDeepseekModel}
          deepseekThinking={deepseekThinking}
          onDeepseekThinkingChange={setDeepseekThinking}
          replyPauseMs={replyPauseMs}
          onReplyPauseMsChange={setReplyPauseMs}
          micEnabled={micEnabled}
          micDeviceId={micDeviceId}
          onMicDeviceIdChange={setMicDeviceId}
          recording={recording}
          configured={providers.configured}
          recognizers={providers.stt}
          reply={providers.reply}
          statusError={providers.error}
          replyHealth={replyState}
          keyChecks={keyChecks}
          localAsr={localAsr.status}
          onLocalRetry={localAsr.retry}
          onKeySaved={() => void providers.refresh()}
          onBack={() => back("/")}
        />
      )}
      {onRecordings && <RecordingsPage sessions={sessions} onBack={() => back("/")} />}
      <div hidden={onSettings || onRecordings}>
        <CallLayout
          desktop={desktop}
          pinned={pinned}
          header={
            <CallHeader
              device={onMac ? <MacAppBadge status={macStatus} /> : <PhoneBadge devices={devices} loading={loading} serial={activeSerial} onSerialChange={setSerial} onRefresh={refresh} />}
              recording={recording}
              warming={capture.phase === "warming"}
              ready={capture.phase === "ready"}
              canStart={canStart}
              onStart={begin}
              onStop={capture.stop}
              phase={capture.phase}
              speaking={capture.speaking}
              elapsedMs={capture.stats.elapsedMs}
              meter={capture.meter}
              switchesOpen={desktop ? switchPanelOpen : switchSheetOpen}
              onToggleSwitches={() => (desktop ? setSwitchPanelOpen((open) => !open) : setSwitchSheetOpen(true))}
              micCall={micCallBar}
              status={<StatusLine recognition={recognitionPart} translation={translationPart} model={modelPart} onOpenSettings={openSettings} />}
              onOpenDetails={() => setDetailsOpen(true)}
              onOpenRecordings={() => navigate("/recordings")}
              onResetLayout={desktop ? () => setDockResetCount((count) => count + 1) : undefined}
              onOpenSettings={openSettings}
            />
          }
          pinnedBar={<PinnedBar recording={recording} phase={capture.phase} speaking={capture.speaking} elapsedMs={capture.stats.elapsedMs} onStop={capture.stop} onUnpin={() => setPinned(false)} micCall={micCallBar} />}
          alerts={
            <>
              {onMac ? <MacAppAlert status={macStatus} /> : <PhoneAlerts devices={devices} fetchError={fetchError} serial={activeSerial} />}
              {phoneLost.lost && <PhoneLostNotice onDismiss={phoneLost.dismiss} />}
              <CaptureErrorAlert error={capture.error} />
              {capture.monitorError && (
                <p role="alert" className="text-xs text-destructive">
                  无法开启监听：{capture.monitorError}
                </p>
              )}
            </>
          }
          switches={<SwitchDock open={switchPanelOpen} onOpenChange={setSwitchPanelOpen}>{switchBody}</SwitchDock>}
          conversation={
            <ConversationPanel
              snapshot={snapshot}
              conversation={conversation}
              manualInput={!recognize}
              recording={recording}
              mic={{ enabled: micActive, state: capture.micState, level: capture.micLevel }}
              dockedReply={desktop ? speakCard : <>{speakCard}{reply}</>}
              className={desktop ? undefined : "flex-1"}
              onPin={pinned ? undefined : () => setPinned(true)}
              typedInput={typedMode && { mode: typedMode, onSpeak: (text) => host.speakFlow.submit(text) }}
              drafts={{ other: otherDraft, mine: mineDraft, onOtherChange: setOtherDraft, onMineChange: setMineDraft }}
            />
          }
          reply={reply}
          opening={<OpeningCard opening={opening} onClear={() => host.topicTidy.clearOpening()} collapsed={openingCollapsed} onCollapsedChange={setOpeningCollapsed} recording={recording} conversationEpoch={snapshot.epoch} />}
          phrases={<PhrasesCard phrases={prep?.phrases ?? []} onClear={() => host.topicTidy.clearPhrases()} className={desktop ? "rounded-xl bg-card shadow-sm" : undefined} />}
          topic={topicBlock}
          words={<WordsCard prep={prep} recording={recording} onClear={() => host.topicTidy.clearWords()} />}
          dockLayout={dockLayout}
          onDockLayoutChange={setDockLayout}
          dockResetCount={dockResetCount}
        />
        {!desktop && (
          <SwitchSheet open={switchSheetOpen} onOpenChange={setSwitchSheetOpen}>
            {switchBody}
          </SwitchSheet>
        )}
        <DetailsDialog
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          capture={capture}
          phase={capture.phase}
          phoneConnected={phoneReady}
          onMac={onMac}
          autoGain={autoGain}
          showWaveform={detailedWaveform}
          status={<StatusLine recognition={recognitionPart} translation={translationPart} model={modelPart} />}
        />
      </div>
    </>
  )
}
