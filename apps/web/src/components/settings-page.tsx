import type { LocalAsrStatus } from "@api/local-asr/types"
import type { LocalMtStatus } from "@api/local-mt/types"
import { Button } from "@workspace/ui/components/button"
import { ArrowLeft, Mic } from "lucide-react"
import { useEffect } from "react"
import { KeyRow } from "@/components/key-row"
import { ModelSettings } from "@/components/model-settings"
import { useAudioInputs } from "@/hooks/use-audio-inputs"
import type { ProviderStatus, ReplyBackendStatus } from "@/hooks/use-providers"
import { FIELD_CLASS } from "@/lib/field-class"
import type { ReplyProvider } from "@/lib/reply-client"
import { type KeyChecks, runKeyCheck } from "@/lib/key-check-store"
import type { Health } from "@/lib/health"
import { cn } from "@workspace/ui/lib/utils"
import { REPLY_PAUSE_OPTIONS_MS } from "@/lib/preferences"
import { RECOGNIZERS } from "@/lib/recognizers"
import { DEEPSEEK_KEY } from "@/lib/reply-providers"

const THINKING_OPTIONS = [
  { value: "off", label: "关（最快）" },
  { value: "low", label: "低" },
  { value: "high", label: "高（推荐）" },
  { value: "max", label: "最高" },
]

/** What is left here is what rarely changes; every switch and every choice made during a call is in the main screen's switch panel. */
export interface SettingsPageProps {
  translator: "model" | "plamo"
  localMt: LocalMtStatus
  onLocalMtRetry: () => void
  replyProvider: ReplyProvider
  deepseekModel: string
  onDeepseekModelChange: (model: string) => void
  deepseekThinking: string
  onDeepseekThinkingChange: (thinking: string) => void
  replyPauseMs: number
  onReplyPauseMsChange: (ms: number) => void
  micEnabled: boolean
  micDeviceId: string | undefined
  onMicDeviceIdChange: (deviceId: string | undefined) => void
  recording: boolean
  configured: Record<string, boolean> | undefined
  recognizers: ProviderStatus[]
  reply: ReplyBackendStatus | undefined
  statusError: string | undefined
  replyHealth: Health
  keyChecks: KeyChecks
  localAsr: LocalAsrStatus
  onLocalRetry: () => void
  onKeySaved: () => void
  onBack: () => void
}

const SECTION = "flex flex-col gap-2 rounded-xl border bg-card p-3"

export function SettingsPage(props: SettingsPageProps) {
  const audioInputs = useAudioInputs()
  const cloudRecognizers = RECOGNIZERS.filter((recognizer) => !recognizer.local)
  const localRecognizer = RECOGNIZERS.find((recognizer) => recognizer.local)
  const configuredKeys = [...cloudRecognizers.map((recognizer) => recognizer.keyName), DEEPSEEK_KEY].filter((keyName) => props.configured?.[keyName]).join(",")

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

      <p className="px-1 text-xs text-muted-foreground">开关和日常的选择（识别服务、翻译来源、回复模型、难度、麦克风等）都在主界面的「开关」面板里，这里只放密钥、模型名、设备等很少改的东西。</p>

      <section className={SECTION}>
        <h2 className="text-sm font-medium">识别服务的密钥</h2>
        {props.statusError && <p className="text-xs text-destructive">读不到配置状态：{props.statusError}</p>}
        {cloudRecognizers.map((recognizer) => {
          const info = props.recognizers.find((provider) => provider.id === recognizer.id)
          return (
            <div key={recognizer.id} className="flex flex-col gap-1">
              <h3 className="text-xs font-medium">
                {recognizer.label}
                {info && <span className="ml-1.5 font-normal text-muted-foreground">模型：{info.model}</span>}
              </h3>
              <KeyRow keyName={recognizer.keyName} configured={props.configured?.[recognizer.keyName]} check={props.keyChecks[recognizer.keyName]} onSaved={props.onKeySaved} />
            </div>
          )
        })}
        {localRecognizer && <LocalAsrPanel status={props.localAsr} onRetry={props.onLocalRetry} />}
      </section>

      <section className={SECTION}>
        <h2 className="text-sm font-medium">模型</h2>
        {props.translator === "plamo" && (
          <>
            <LocalMtPanel status={props.localMt} onRetry={props.onLocalMtRetry} />
            <p className="text-xs text-muted-foreground">Built with PLaMo</p>
          </>
        )}
        <h3 className="text-xs font-medium">DeepSeek</h3>
        <KeyRow keyName={DEEPSEEK_KEY} configured={props.configured?.[DEEPSEEK_KEY]} check={props.keyChecks[DEEPSEEK_KEY]} onSaved={props.onKeySaved} />
        <label className="flex flex-col gap-0.5 text-sm">
          <span className="text-xs text-muted-foreground">DeepSeek 模型</span>
          <input value={props.deepseekModel} onChange={(event) => props.onDeepseekModelChange(event.target.value)} placeholder={props.reply?.deepseek.model ?? "deepseek-flash"} className={FIELD_CLASS} />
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
        <h3 className="text-xs font-medium">Claude（OS）</h3>
        <ModelSettings />
        <ReplyStatusLine health={props.replyHealth} />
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
      </section>

      <section className={SECTION}>
        <h2 className="flex items-center gap-1.5 text-sm font-medium">
          <Mic className="size-4" aria-hidden />
          我的麦克风
        </h2>
        {props.micEnabled ? (
          <label className="flex flex-col gap-0.5 text-sm">
            <span className="text-xs text-muted-foreground">麦克风</span>
            <select value={props.micDeviceId ?? ""} disabled={props.recording} onChange={(event) => props.onMicDeviceIdChange(event.target.value || undefined)} className={FIELD_CLASS}>
              <option value="">默认麦克风</option>
              {props.micDeviceId && !audioInputs.some((input) => input.deviceId === props.micDeviceId) && <option value={props.micDeviceId}>已保存的麦克风（未连接）</option>}
              {audioInputs.map((input) => (
                <option key={input.deviceId} value={input.deviceId}>
                  {input.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="text-xs text-muted-foreground">「我的麦克风」没有打开，在主界面的开关面板里打开。</p>
        )}
        {props.recording && <p className="text-xs text-muted-foreground">正在录音，停止后才能更改。</p>}
      </section>
    </div>
  )
}

function LocalStatusLine({ name, status, onRetry }: { name: string; status: LocalAsrStatus; onRetry: () => void }) {
  return (
    <>
      <p>
        {name}：
        {status.state === "off" && <span className="text-muted-foreground">未载入（在开关面板的「内存」里载入）</span>}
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
      <p className="leading-snug text-muted-foreground">不用 key，不联网。在开关面板的「内存」里载入后运行（常驻约 2.6 GB 内存，载入时峰值约 4 GB）；换成别的识别服务、关掉识别、卸载或关页面后退出。只出日语原文，中文由下面的模型翻译。</p>
    </div>
  )
}

function LocalMtPanel({ status, onRetry }: { status: LocalMtStatus; onRetry: () => void }) {
  return (
    <div className="flex flex-col gap-1 text-xs" aria-live="polite">
      <LocalStatusLine name="本地翻译" status={status} onRetry={onRetry} />
      <p className="leading-snug text-muted-foreground">
        不用 key，不联网，在开关面板的「内存」里载入后运行（内存峰值约 4.3 GB）。翻译出错时只显示日语和错误，不会改用云端。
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
