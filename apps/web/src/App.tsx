import type { SourceId } from "@api/types"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Switch } from "@workspace/ui/components/switch"
import { Check, Play, Square, TriangleAlert } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { ConversationPanel } from "@/components/conversation-panel"
import { LiveView } from "@/components/live-view"
import { ModelSettings } from "@/components/model-settings"
import { PhoneStatus } from "@/components/phone-status"
import { SessionsList } from "@/components/sessions-list"
import { StatusPanel } from "@/components/status-panel"
import { useCapture } from "@/hooks/use-capture"
import { useDevices } from "@/hooks/use-devices"
import { useProviders } from "@/hooks/use-providers"
import { useSessions } from "@/hooks/use-sessions"
import { formatClock, formatKilobytes } from "@/lib/format"
import { ConversationHost } from "@/lib/conversation-host"
import { applyLatencyDefaults } from "@/lib/os-model"
import { loadPreferences, parseKeyterms, savedSource, savePreferences } from "@/lib/preferences"
import type { ReplyProvider } from "@/lib/reply-client"
import { ORDINARY_CALL, PHONE_SOUND } from "@/lib/sources"

const EXPECTED_KILOBYTES_PER_SECOND = 96
const FIELD_CLASS =
  "w-full rounded-lg border bg-background px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
const TOPIC_PLACEHOLDER = "想预约明天晚上 7 点 2 个人，问需不需要订金，有没有包间"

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

  const [sttProvider, setSttProvider] = useState(() => loadPreferences().sttProvider ?? "")
  const [translate, setTranslate] = useState(() => loadPreferences().translate ?? false)
  const [topic, setTopic] = useState(() => loadPreferences().topic ?? "")
  const [keytermsText, setKeytermsText] = useState(() => loadPreferences().keyterms ?? "")
  const [replyProvider, setReplyProvider] = useState<ReplyProvider>(() => (loadPreferences().replyProvider === "claude-os" ? "claude-os" : "deepseek"))
  const [deepseekModel, setDeepseekModel] = useState(() => loadPreferences().deepseekModel ?? "")
  const [difficulty, setDifficulty] = useState<"n5" | "n4">(() => (loadPreferences().difficulty === "n4" ? "n4" : "n5"))
  const providers = useProviders()

  const [host] = useState(() => new ConversationHost())
  const { conversation } = host
  const keyterms = useMemo(() => parseKeyterms(keytermsText), [keytermsText])
  const topicRef = useRef(topic)
  useEffect(() => {
    topicRef.current = topic
    host.configure({ topic, keyterms, difficulty }, { provider: replyProvider, deepseekModel })
  }, [host, topic, keyterms, difficulty, replyProvider, deepseekModel])

  const snapshot = useSyncExternalStore(conversation.subscribe, conversation.getSnapshot)

  useEffect(() => {
    if (replyProvider === "claude-os") void applyLatencyDefaults()
  }, [replyProvider])

  const getBeginConfig = useCallback(
    () => ({
      topic: topicRef.current,
      keyterms,
      provider: sttProvider || undefined,
      translate,
    }),
    [keyterms, sttProvider, translate],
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
      sttProvider,
      translate,
      topic,
      keyterms: keytermsText,
      replyProvider,
      deepseekModel,
      difficulty,
    })
  }, [source, activeSerial, autoGain, sttProvider, translate, topic, keytermsText, replyProvider, deepseekModel, difficulty])

  const { recording } = capture
  useEffect(() => {
    void refreshSessions()
  }, [recording, refreshSessions])

  const canStart = phoneReady
  const kilobytesPerSecond = capture.stats.bytesPerSec / 1000
  const experimental = source === ORDINARY_CALL

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-6xl flex-col gap-3 px-4 py-4">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-base font-semibold tracking-tight">电话助手</h1>
        <span className="text-xs text-muted-foreground">只录对方的声音</span>
      </header>

      <PhoneStatus devices={devices} loading={loading} fetchError={fetchError} serial={activeSerial} onSerialChange={setSerial} onRefresh={refresh} />

      <div className="grid gap-3 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <section className="flex flex-col gap-4 rounded-xl border bg-card p-4">
          <StatusPanel phase={capture.phase} speaking={capture.speaking} phoneConnected={phoneReady} />

          <div className="flex flex-col gap-1.5">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">本次通话主题</span>
              <textarea
                value={topic}
                onChange={(event) => setTopic(event.target.value)}
                rows={3}
                placeholder={TOPIC_PLACEHOLDER}
                className={`${FIELD_CLASS} resize-y`}
              />
            </label>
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
            <div className="mt-2 flex flex-col gap-3">
              <fieldset className="flex flex-col gap-1.5" disabled={recording}>
                <legend className="mb-1 font-medium">语音识别</legend>
                <select value={sttProvider} onChange={(event) => setSttProvider(event.target.value)} aria-label="语音识别服务" className={FIELD_CLASS}>
                  <option value="">关闭</option>
                  <option value="elevenlabs">ElevenLabs Scribe v2</option>
                  <option value="qwen">阿里 Qwen3-ASR</option>
                  <option value="soniox">Soniox</option>
                </select>
                {sttProvider === "soniox" && (
                  <label className="flex items-center justify-between gap-3">
                    <span>
                      Soniox 同时翻译成中文
                      <span className="ml-1.5 text-xs text-muted-foreground">默认关</span>
                    </span>
                    <Switch checked={translate} onCheckedChange={setTranslate} />
                  </label>
                )}
                <ul className="flex flex-col gap-0.5 text-xs">
                  {providers.stt.map((provider) => (
                    <li key={provider.id} className="flex items-center justify-between gap-2">
                      <span>{provider.label}</span>
                      <span className={provider.configured ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}>
                        {provider.configured ? "已配置" : `未配置（${provider.keyName}）`}
                      </span>
                    </li>
                  ))}
                  {providers.error && <li className="text-destructive">读不到配置状态：{providers.error}</li>}
                </ul>
                <p className="text-xs leading-snug text-muted-foreground">密钥写在应用目录的 .env.local 里（见 .env.local.example），改完不用重启。</p>
              </fieldset>

              <fieldset className="flex flex-col gap-1.5">
                <legend className="mb-1 font-medium">回复建议</legend>
                <select
                  value={replyProvider}
                  onChange={(event) => setReplyProvider(event.target.value as ReplyProvider)}
                  aria-label="回复用的模型"
                  className={FIELD_CLASS}
                >
                  <option value="deepseek">DeepSeek</option>
                  <option value="claude-os">Claude（OS）</option>
                </select>
                {replyProvider === "deepseek" ? (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs text-muted-foreground">模型</span>
                      <input
                        value={deepseekModel}
                        onChange={(event) => setDeepseekModel(event.target.value)}
                        placeholder={providers.reply?.deepseek.model ?? "deepseek-flash"}
                        className={FIELD_CLASS}
                      />
                    </label>
                    <p className="text-xs">
                      状态：
                      {!providers.reply?.deepseek.configured ? (
                        <span className="text-muted-foreground">未配置（DEEPSEEK_API_KEY）</span>
                      ) : snapshot.blocked || snapshot.entries.some((entry) => entry.replyError) ? (
                        <span className="text-destructive">
                          错误：
                          {snapshot.blocked?.message ?? snapshot.entries.findLast((entry) => entry.replyError)?.replyError}
                        </span>
                      ) : (
                        <span className="text-emerald-600 dark:text-emerald-400">可用</span>
                      )}
                    </p>
                  </>
                ) : (
                  <>
                    <ModelSettings />
                    {snapshot.blocked && <p className="text-xs text-destructive">状态：{snapshot.blocked.message}</p>}
                  </>
                )}
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">回复难度</span>
                  <select
                    value={difficulty}
                    onChange={(event) => setDifficulty(event.target.value as "n5" | "n4")}
                    aria-label="回复难度"
                    className={FIELD_CLASS}
                  >
                    <option value="n5">最简单（N5）</option>
                    <option value="n4">简单（N4）</option>
                  </select>
                </label>
              </fieldset>

              <div className="flex flex-col gap-1.5">
                <label className="flex items-center justify-between gap-3">
                  <span>
                    实验：普通电话
                    <span className="ml-1.5 text-xs text-muted-foreground">未验证</span>
                  </span>
                  <Switch checked={experimental} disabled={recording} onCheckedChange={(checked) => setSource(checked ? ORDINARY_CALL : PHONE_SOUND)} />
                </label>
                <p className="text-xs leading-snug text-muted-foreground">
                  只录手机自带拨号打的电话，这台手机还没验证过；默认关闭时录的是「手机声音」（楽天 Link 等网络电话、手机里的视频，手机照常出声）。
                </p>
              </div>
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
                <pre className="overflow-x-auto font-mono text-xs break-words whitespace-pre-wrap text-foreground/80">{capture.error.details.join("\n")}</pre>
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

      <ConversationPanel snapshot={snapshot} conversation={conversation} />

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
