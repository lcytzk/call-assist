import type { LocalAsrStatus } from "@api/local-asr/types"
import type { LocalMtStatus } from "@api/local-mt/types"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Switch } from "@workspace/ui/components/switch"
import { ArrowLeft, Mic } from "lucide-react"
import { useEffect } from "react"
import { KeyRow } from "@/components/key-row"
import { ModelSettings } from "@/components/model-settings"
import { useAudioInputs } from "@/hooks/use-audio-inputs"
import type { ProviderStatus, ReplyBackendStatus } from "@/hooks/use-providers"
import { FIELD_CLASS } from "@/lib/field-class"
import type { ReplyProvider } from "@/lib/reply-client"
import { checkOfModel, type KeyChecks, runKeyCheck } from "@/lib/key-check-store"
import type { Health } from "@/lib/health"
import { cn } from "@workspace/ui/lib/utils"
import { modelUse } from "@/lib/model-use"
import { REPLY_PAUSE_OPTIONS_MS } from "@/lib/preferences"
import { effectiveMicMode, RECOGNIZERS, type RecognizerId, recognizerById, UTTERANCE_UNSUPPORTED } from "@/lib/recognizers"
import { DEEPSEEK_KEY, REPLY_PROVIDERS } from "@/lib/reply-providers"

const THINKING_OPTIONS = [
  { value: "off", label: "关（最快）" },
  { value: "low", label: "低" },
  { value: "high", label: "高（推荐）" },
  { value: "max", label: "最高" },
]

export interface SettingsPageProps {
  recognizer: RecognizerId
  onRecognizerChange: (recognizer: RecognizerId) => void
  translate: boolean
  onTranslateChange: (translate: boolean) => void
  translateByModel: boolean
  onTranslateByModelChange: (translateByModel: boolean) => void
  suggestReply: boolean
  onSuggestReplyChange: (suggestReply: boolean) => void
  providerTranslates: boolean
  translator: "model" | "plamo"
  onTranslatorChange: (translator: "model" | "plamo") => void
  localMt: LocalMtStatus
  onLocalMtRetry: () => void
  replyProvider: ReplyProvider
  onReplyProviderChange: (provider: ReplyProvider) => void
  deepseekModel: string
  onDeepseekModelChange: (model: string) => void
  deepseekThinking: string
  onDeepseekThinkingChange: (thinking: string) => void
  difficulty: "n5" | "n4"
  onDifficultyChange: (difficulty: "n5" | "n4") => void
  replyPauseMs: number
  onReplyPauseMsChange: (ms: number) => void
  micEnabled: boolean
  onMicEnabledChange: (enabled: boolean) => void
  micGate: boolean
  onMicGateChange: (enabled: boolean) => void
  micMode: "realtime" | "utterance"
  onMicModeChange: (mode: "realtime" | "utterance") => void
  otherGate: boolean
  onOtherGateChange: (enabled: boolean) => void
  micDeviceId: string | undefined
  onMicDeviceIdChange: (deviceId: string | undefined) => void
  ordinaryCall: boolean
  onOrdinaryCallChange: (enabled: boolean) => void
  recording: boolean
  configured: Record<string, boolean> | undefined
  recognizerInfo: ProviderStatus | undefined
  reply: ReplyBackendStatus | undefined
  statusError: string | undefined
  replyHealth: Health
  keyChecks: KeyChecks
  localAsr: LocalAsrStatus
  onLocalRetry: () => void
  onKeySaved: () => void
  onBack: () => void
}

interface Option<Id extends string> {
  id: Id
  label: string
  summary: string
  tag?: string
  /** One short line about the option's current state, e.g. its key check. */
  status?: { text: string; tone: "ok" | "slow" | "bad" | "muted" }
}

const STATUS_TONE: Record<NonNullable<Option<string>["status"]>["tone"], string> = {
  ok: "text-xs text-emerald-600 dark:text-emerald-400",
  slow: "text-xs text-amber-600 dark:text-amber-400",
  bad: "text-xs text-destructive",
  muted: "text-xs text-muted-foreground",
}

function OptionCards<Id extends string>({
  name,
  options,
  value,
  disabled,
  onChange,
}: {
  name: string
  options: Option<Id>[]
  value: Id
  disabled?: boolean
  onChange: (id: Id) => void
}) {
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
      {options.map((option) => (
        <label
          key={option.id}
          className="flex cursor-pointer items-start gap-2 rounded-lg border bg-card px-2.5 py-1.5 has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-not-allowed has-disabled:opacity-60"
        >
          <input
            type="radio"
            name={name}
            value={option.id}
            checked={option.id === value}
            disabled={disabled}
            onChange={() => onChange(option.id)}
            className="mt-1 accent-primary"
          />
          <span className="flex min-w-0 flex-col">
            <span className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
              {option.label}
              {option.tag && <Badge variant="secondary">{option.tag}</Badge>}
            </span>
            <span className="text-xs text-muted-foreground">{option.summary}</span>
            {option.status && <span className={STATUS_TONE[option.status.tone]}>{option.status.text}</span>}
          </span>
        </label>
      ))}
    </div>
  )
}

export function SettingsPage(props: SettingsPageProps) {
  const recognizer = recognizerById(props.recognizer)
  const utteranceUnsupported = !recognizer.utterance
  const micMode = effectiveMicMode(props.micMode, recognizer)
  const replyIsDeepseek = props.replyProvider === "deepseek"
  const localTranslation = props.translator === "plamo"
  const use = modelUse({ ...props, translateByModel: props.translateByModel && !localTranslation })
  const translates = props.translateByModel && !props.providerTranslates
  const translatorOptions: Option<"model" | "plamo">[] = [
    { id: "model", label: "云端模型", summary: "默认，用下面选的模型" },
    { id: "plamo", label: "PLaMo 3 2B", tag: "本地", summary: "这台 Mac 上翻译", status: localTranslation ? localCardStatus(props.localMt) : undefined },
  ]
  const recognizerKeys = [...new Set(RECOGNIZERS.flatMap((option) => option.keyName || []))]
  const configuredKeys = [...recognizerKeys, ...(use !== "none" && replyIsDeepseek ? [DEEPSEEK_KEY] : [])].filter((keyName) => props.configured?.[keyName]).join(",")

  const audioInputs = useAudioInputs()
  const recognizerOptions = RECOGNIZERS.map((option) => ({ ...option, status: option.local ? localCardStatus(option.id === props.recognizer ? props.localAsr : undefined) : cardStatus(option.keyName, option.modelId, props) }))
  const recognizerCheck = checkOfModel(props.keyChecks[recognizer.keyName], recognizer.modelId)

  useEffect(() => {
    for (const keyName of configuredKeys.split(",").filter(Boolean)) void runKeyCheck(keyName)
  }, [configuredKeys])

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-2xl flex-col gap-2 px-3 py-2">
      <header className="flex items-center gap-1">
        <Button variant="ghost" size="icon" aria-label="返回" onClick={props.onBack}>
          <ArrowLeft aria-hidden />
        </Button>
        <h1 className="text-base font-semibold tracking-tight">设置</h1>
      </header>

      <p className="px-1 text-xs text-muted-foreground">「代我说日语」的开关和调试项在主界面顶栏下面的一条里。</p>

      <section className="flex flex-col gap-2 rounded-xl border bg-card p-3">
        <h2 className="text-sm font-medium">识别</h2>
        <OptionCards name="识别服务" options={recognizerOptions} value={props.recognizer} disabled={props.recording} onChange={props.onRecognizerChange} />
        {props.recording && <p className="text-xs text-muted-foreground">正在录音，停止后才能换识别服务。</p>}
        {props.statusError && <p className="text-xs text-destructive">读不到配置状态：{props.statusError}</p>}
        {props.recognizerInfo && (
          <p className="text-xs text-muted-foreground">
            模型：{props.recognizerInfo.model}
            {props.recognizerInfo.region && ` · ${props.recognizerInfo.region}`}
          </p>
        )}
        {recognizer.local ? (
          <LocalAsrPanel status={props.localAsr} onRetry={props.onLocalRetry} />
        ) : (
          <KeyRow keyName={recognizer.keyName} configured={props.configured?.[recognizer.keyName]} check={recognizerCheck} onSaved={props.onKeySaved} />
        )}
        {recognizer.translateOption && (
          <label className="flex min-h-8 items-center justify-between gap-3 text-sm">
            <span>
              同时翻译成中文
              <span className="ml-1.5 text-xs text-muted-foreground">默认关</span>
            </span>
            <Switch checked={props.translate} disabled={props.recording} onCheckedChange={props.onTranslateChange} />
          </label>
        )}
        {!recognizer.local && (
          <label className="flex min-h-8 items-center justify-between gap-3 text-sm">
            <span>
              对方：没说话时不上传
              <span className="ml-1.5 text-xs text-muted-foreground">省识别费用，默认关</span>
            </span>
            <Switch checked={props.otherGate} disabled={props.recording} onCheckedChange={props.onOtherGateChange} />
          </label>
        )}
      </section>

      <section className="flex flex-col gap-2 rounded-xl border bg-card p-3">
        <h2 className="text-sm font-medium">翻译与建议回复（模型）</h2>
        <label className="flex min-h-8 items-center justify-between gap-3 text-sm">
          <span>
            翻译
            {props.providerTranslates && <span className="ml-1.5 text-xs text-muted-foreground">{recognizer.alwaysTranslates ? "由识别服务翻译（同传）" : `由 ${recognizer.shortName} 翻译`}</span>}
          </span>
          <Switch checked={translates} disabled={props.providerTranslates} onCheckedChange={props.onTranslateByModelChange} />
        </label>
        {translates && (
          <>
            <OptionCards name="翻译方式" options={translatorOptions} value={props.translator} onChange={props.onTranslatorChange} />
            {localTranslation && <LocalMtPanel status={props.localMt} onRetry={props.onLocalMtRetry} suggestReply={props.suggestReply} />}
            <p className="text-xs text-muted-foreground">Built with PLaMo</p>
          </>
        )}
        <label className="flex min-h-8 items-center justify-between gap-3 text-sm">
          <span>建议回复</span>
          <Switch checked={props.suggestReply} onCheckedChange={props.onSuggestReplyChange} />
        </label>

        {use === "none" ? (
          <p className="text-xs text-muted-foreground">模型未使用</p>
        ) : (
          <>
            <OptionCards name="模型" options={REPLY_PROVIDERS} value={props.replyProvider} onChange={props.onReplyProviderChange} />
            {replyIsDeepseek ? (
              <>
                <KeyRow keyName={DEEPSEEK_KEY} configured={props.configured?.[DEEPSEEK_KEY]} check={props.keyChecks[DEEPSEEK_KEY]} onSaved={props.onKeySaved} />
                <label className="flex flex-col gap-0.5 text-sm">
                  <span className="text-xs text-muted-foreground">DeepSeek 模型</span>
                  <input
                    value={props.deepseekModel}
                    onChange={(event) => props.onDeepseekModelChange(event.target.value)}
                    placeholder={props.reply?.deepseek.model ?? "deepseek-flash"}
                    className={FIELD_CLASS}
                  />
                </label>
                <label className="flex min-h-8 items-center justify-between gap-3 text-sm">
                  <span>思考强度</span>
                  <select value={props.deepseekThinking || "high"} onChange={(event) => props.onDeepseekThinkingChange(event.target.value)} className={cn(FIELD_CLASS, "w-auto")}>
                    {THINKING_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <ModelSettings />
            )}
            <ReplyStatusLine health={props.replyHealth} />

            {props.suggestReply && (
              <label className="flex min-h-8 items-center justify-between gap-3 text-sm">
                <span>对方停顿多久后给建议</span>
                <select value={props.replyPauseMs} onChange={(event) => props.onReplyPauseMsChange(Number(event.target.value))} className={cn(FIELD_CLASS, "w-auto")}>
                  {REPLY_PAUSE_OPTIONS_MS.map((ms) => (
                    <option key={ms} value={ms}>
                      {ms / 1000} 秒
                    </option>
                  ))}
                </select>
              </label>
            )}

            {props.suggestReply && (
              <label className="flex flex-col gap-0.5 text-sm">
                <span>回复难度</span>
                <select value={props.difficulty} onChange={(event) => props.onDifficultyChange(event.target.value as "n5" | "n4")} className={FIELD_CLASS}>
                  <option value="n5">最简单（N5）</option>
                  <option value="n4">简单（N4）</option>
                </select>
              </label>
            )}
          </>
        )}
      </section>

      <section className="flex flex-col gap-2 rounded-xl border bg-card p-3">
        <h2 className="flex items-center gap-1.5 text-sm font-medium">
          <Mic className="size-4" aria-hidden />
          我的麦克风
        </h2>
        <label className="flex min-h-8 items-center justify-between gap-3 text-sm">
          <span>
            识别我说的话
            <span className="ml-1.5 text-xs text-muted-foreground">识别你说的日语，让建议回复知道你实际说了什么</span>
          </span>
          <Switch checked={props.micEnabled} disabled={props.recording} onCheckedChange={props.onMicEnabledChange} />
        </label>
        {props.micEnabled && (
          <label className="flex min-h-8 items-center justify-between gap-3 text-sm">
            <span>
              识别方式
              <span className="ml-1.5 text-xs text-muted-foreground">
                {utteranceUnsupported ? UTTERANCE_UNSUPPORTED : recognizer.local ? "本地识别只有逐句，声音不发给云端" : micMode === "utterance" ? "说完一句再识别，结果晚一点出现，按说话先后排好" : "边说边出字"}
              </span>
            </span>
            <select
              value={micMode}
              disabled={props.recording || recognizer.local}
              onChange={(event) => props.onMicModeChange(event.target.value as "realtime" | "utterance")}
              className={cn(FIELD_CLASS, "w-auto")}
            >
              <option value="realtime">实时</option>
              <option value="utterance" disabled={utteranceUnsupported}>
                逐句（非实时）
              </option>
            </select>
          </label>
        )}
        {props.micEnabled && micMode === "realtime" && (
          <label className="flex min-h-8 items-center justify-between gap-3 text-sm">
            <span>
              没说话时不上传
              <span className="ml-1.5 text-xs text-muted-foreground">省识别费用，默认关</span>
            </span>
            <Switch checked={props.micGate} disabled={props.recording} onCheckedChange={props.onMicGateChange} />
          </label>
        )}
        {props.micEnabled && (
          <label className="flex flex-col gap-0.5 text-sm">
            <span className="text-xs text-muted-foreground">麦克风</span>
            <select
              value={props.micDeviceId ?? ""}
              disabled={props.recording}
              onChange={(event) => props.onMicDeviceIdChange(event.target.value || undefined)}
              className={FIELD_CLASS}
            >
              <option value="">默认麦克风</option>
              {props.micDeviceId && !audioInputs.some((input) => input.deviceId === props.micDeviceId) && <option value={props.micDeviceId}>已保存的麦克风（未连接）</option>}
              {audioInputs.map((input) => (
                <option key={input.deviceId} value={input.deviceId}>
                  {input.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {props.recording && <p className="text-xs text-muted-foreground">正在录音，停止后才能更改。</p>}
      </section>

      <section className="flex flex-col gap-1 rounded-xl border bg-card p-3">
        <h2 className="text-sm font-medium">实验</h2>
        <label className="flex min-h-8 items-center justify-between gap-3 text-sm">
          <span>
            普通电话
            <span className="ml-1.5 text-xs text-muted-foreground">未验证</span>
          </span>
          <Switch checked={props.ordinaryCall} disabled={props.recording} onCheckedChange={props.onOrdinaryCallChange} />
        </label>
        <p className="text-xs leading-snug text-muted-foreground">
          只录手机自带拨号打的电话，这台手机还没验证过；默认关闭时录的是「手机声音」（楽天 Link 等网络电话、手机里的视频，手机照常出声）。
        </p>
      </section>
    </div>
  )
}

function cardStatus(keyName: string, modelId: string | undefined, { configured, keyChecks }: SettingsPageProps): Option<string>["status"] {
  if (!configured?.[keyName]) return undefined
  const check = checkOfModel(keyChecks[keyName], modelId)
  if (check?.status === "checking") return { text: "检测中…", tone: "muted" }
  if (check?.status === "ok") {
    const text = check.latencyMs !== undefined ? `可用 · ${check.latencyMs} ms` : "可用"
    return { text, tone: check.latencyMs !== undefined && check.latencyMs >= 1000 ? "slow" : "ok" }
  }
  if (check?.status === "failed") return { text: check.short ?? check.reason, tone: "bad" }
  return undefined
}

function localCardStatus(status: LocalAsrStatus | undefined): Option<string>["status"] {
  if (status?.state === "starting") return { text: "启动中…", tone: "muted" }
  if (status?.state === "ready") return { text: "就绪", tone: "ok" }
  return status?.state === "error" ? { text: "出错", tone: "bad" } : undefined
}

function LocalStatusLine({ name, status, onRetry }: { name: string; status: LocalAsrStatus; onRetry: () => void }) {
  return (
    <>
      <p>
        {name}：
        {status.state === "off" && <span className="text-muted-foreground">未启动</span>}
        {status.state === "starting" && <span className="text-muted-foreground">启动中…（载入模型并预热）</span>}
        {status.state === "ready" && (
          <span className="text-emerald-600 dark:text-emerald-400">
            就绪
            {status.loadMs !== undefined && ` · 启动用时 ${(status.loadMs / 1000).toFixed(1)} 秒`}
            {status.peakMemoryGb !== undefined && ` · 内存峰值 ${status.peakMemoryGb.toFixed(1)} GB`}
          </span>
        )}
        {status.state === "error" && <span className="break-words text-destructive">出错：{status.message}</span>}
      </p>
      {status.state === "error" && (
        <Button variant="outline" size="sm" className="self-start" onClick={onRetry}>
          重试
        </Button>
      )}
    </>
  )
}

function LocalAsrPanel({ status, onRetry }: { status: LocalAsrStatus; onRetry: () => void }) {
  return (
    <div className="flex flex-col gap-1 text-xs" aria-live="polite">
      <LocalStatusLine name="本地识别" status={status} onRetry={onRetry} />
      <p className="leading-snug text-muted-foreground">不用 key，不联网。只在选中它且「识别」开着时运行（常驻约 2.6 GB 内存，载入时峰值约 4 GB），换成别的识别服务、关掉识别或页面后退出。只出日语原文，中文由下面的模型翻译。</p>
    </div>
  )
}

function LocalMtPanel({ status, onRetry, suggestReply }: { status: LocalMtStatus; onRetry: () => void; suggestReply: boolean }) {
  return (
    <div className="flex flex-col gap-1 text-xs" aria-live="polite">
      <LocalStatusLine name="本地翻译" status={status} onRetry={onRetry} />
      <p className="leading-snug text-muted-foreground">
        不用 key，不联网，只在选中时运行（内存峰值约 4.3 GB）。翻译出错时只显示日语和错误，不会改用云端。
        {suggestReply && "建议回复仍由下面的模型生成，对话文字会发给它。"}
      </p>
    </div>
  )
}

function ReplyStatusLine({ health }: { health: Health }) {
  if (health.kind === "unknown") return null
  return (
    <p className="text-xs">
      模型状态：
      {health.kind === "ok" && <span className="text-emerald-600 dark:text-emerald-400">可用</span>}
      {health.kind === "missing" && <span className="text-muted-foreground">未配置（{health.names.join("、")}）</span>}
      {health.kind === "error" && <span className="text-destructive">错误：{health.message}</span>}
    </p>
  )
}
