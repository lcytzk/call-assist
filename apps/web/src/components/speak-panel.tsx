import type { LocalTtsState } from "@api/local-tts/types"
import type { InjectionState, PlayResult, SpeakOutput, SpeakStatus } from "@api/speak/types"
import { Button } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"
import { type ReactNode, useState } from "react"
import { SegmentedRow, SwitchGroup, SwitchRow } from "@/components/switch-rows"
import { type CallMode, MAC_OUTPUT_OPTIONS } from "@/lib/call-mode"
import { speakClient } from "@/lib/speak-client"
import type { SpeakSettings } from "@/lib/speak-settings"

type Tone = "ok" | "busy" | "bad" | "idle"

const ENGINE: Record<LocalTtsState, [string, Tone]> = {
  "not-installed": ["未安装", "bad"],
  stopped: ["未启动", "idle"],
  starting: ["启动中", "busy"],
  ready: ["就绪", "ok"],
  error: ["出错", "bad"],
}
const INJECTION: Record<InjectionState, [string, Tone]> = {
  off: ["未开始", "idle"],
  ready: ["等待念", "busy"],
  registered: ["已注册", "ok"],
  sending: ["发送中", "ok"],
  error: ["出错", "bad"],
}
const CALL: Record<SpeakStatus["call"]["state"], [string, Tone]> = { off: ["未开启", "idle"], idle: ["空闲", "idle"], "in-call": ["通话中", "ok"] }
const DOT: Record<Tone, string> = { ok: "bg-emerald-500", busy: "bg-amber-500", bad: "bg-destructive", idle: "bg-muted-foreground/40" }
const TRY_SENTENCE = "もしもし、予約をお願いしたいのですが。"

const ROW = "flex min-h-8 items-center gap-x-2 text-sm"

function StatusRow({ name, state, message, children }: { name: string; state: [string, Tone]; message?: string; children?: ReactNode }) {
  return (
    <div className={ROW}>
      <span className="w-9 shrink-0 text-muted-foreground">{name}</span>
      <span className={cn("size-2 shrink-0 rounded-full", DOT[state[1]])} aria-hidden />
      <span>{state[0]}</span>
      {message && (
        <span className="min-w-0 truncate text-destructive" title={message}>
          {message}
        </span>
      )}
      {children && <span className="ml-auto">{children}</span>}
    </div>
  )
}

function TryRow({ settings, output, disabled, onStatus }: { settings: SpeakSettings; output: SpeakOutput; disabled: boolean; onStatus: (status: SpeakStatus) => void }) {
  const [text, setText] = useState(TRY_SENTENCE)
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<{ id: string; durationMs: number; synthMs: number }>()
  const [played, setPlayed] = useState<PlayResult>()
  const [error, setError] = useState<string>()

  const play = async (id: string) => {
    setPlayed(await speakClient.play(id, output))
    void speakClient.status().then(onStatus)
  }
  const generate = async () => {
    setBusy(true)
    setError(undefined)
    setPlayed(undefined)
    try {
      const result = await speakClient.synthesize(text)
      setMade(result)
      if (settings.playTiming === "auto") await play(result.id)
    } catch (failure) {
      setMade(undefined)
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const playMade = async () => {
    if (!made) return
    setBusy(true)
    await play(made.id).catch((failure: Error) => setError(failure.message))
    setBusy(false)
  }

  return (
    <fieldset disabled={disabled} className={cn("flex min-w-0 flex-col gap-1 py-1", disabled && "opacity-50")}>
      <legend className="mb-0.5 px-0 text-xs text-muted-foreground">试一句</legend>
      <div className="flex items-center gap-1.5">
        <input lang="ja" value={text} onChange={(event) => setText(event.target.value)} aria-label="试一句的日语" className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        <Button size="sm" disabled={busy || !text.trim() || !settings.synthesize} onClick={() => void generate()}>
          {settings.playTiming === "auto" ? "生成并播放" : "生成"}
        </Button>
        {made && settings.playTiming === "manual" && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void playMade()}>
            播放
          </Button>
        )}
      </div>
      {!settings.synthesize && <p className="text-xs text-muted-foreground">生成语音已关闭，只出日语文字。</p>}
      {(made || played || error) && (
        <p className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
          {made && `合成 ${made.synthMs} ms · 时长 ${made.durationMs} ms`}
          {played?.startMs !== undefined && ` · 发送 ${played.startMs} ms`}
          {played && <span className={played.status === "playing" ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}> · {played.status === "playing" ? "已发出" : (played.message ?? played.status)}</span>}
          {error && <span className="text-destructive">{error}</span>}
        </p>
      )}
    </fieldset>
  )
}

interface Props {
  enabled: boolean
  onEnabledChange: (enabled: boolean) => void
  settings: SpeakSettings
  onSettingsChange: (settings: SpeakSettings) => void
  status: SpeakStatus | undefined
  error: string | undefined
  onStatus: (status: SpeakStatus) => void
  modelLabel: string
  mode: CallMode
}

const OFF_HINT = "先打开「代我说日语」"

export function SpeakSection({ enabled, onEnabledChange, settings, onSettingsChange, status, error, onStatus, modelLabel, mode }: Props) {
  const set = <K extends keyof SpeakSettings>(key: K, value: SpeakSettings[K]) => onSettingsChange({ ...settings, [key]: value })
  const off = !enabled
  const rowHint = off ? OFF_HINT : undefined
  const onMac = mode === "mac"

  return (
    <SwitchGroup title="代我说日语">
      <SwitchRow label="启用" checked={enabled} onChange={onEnabledChange} />
      {onMac ? (
        <SegmentedRow label="输出到" hint={rowHint} disabled={off} value={settings.macOutput} options={MAC_OUTPUT_OPTIONS} onChange={(value) => set("macOutput", value)} />
      ) : (
        <SegmentedRow
          label="输出到"
          hint={rowHint}
          disabled={off}
          value={settings.output}
          options={[
            { value: "phone", label: "手机", title: "发给手机（注入通话）" },
            { value: "mac", label: "Mac", title: "Mac 本机播放" },
          ]}
          onChange={(value) => set("output", value)}
        />
      )}
      <SwitchRow label="生成语音" hint={rowHint} disabled={off} checked={settings.synthesize} onChange={(value) => set("synthesize", value)} />
      <SwitchRow label="说完自动翻译" hint={off ? OFF_HINT : "用中文说完一句马上翻成日语；关了就先放成草稿，点「翻译」才翻"} disabled={off} checked={settings.autoTranslate} onChange={(value) => set("autoTranslate", value)} />
      <SwitchRow label="回译中文" hint={off ? OFF_HINT : "在日语下面显示它的中文意思，用来核对"} disabled={off} checked={settings.backTranslate} onChange={(value) => set("backTranslate", value)} />
      <div className={cn("flex min-h-8 items-center justify-between gap-3 text-sm", off && "opacity-50")} title="翻译用的模型跟着「建议回复」组里的「回复模型」">
        <span>翻译模型</span>
        <span className="text-xs text-muted-foreground">{modelLabel}（同回复模型）</span>
      </div>
      <SwitchRow label="预热引擎" hint={rowHint} disabled={off} checked={settings.prewarm} onChange={(value) => set("prewarm", value)} />
      <SegmentedRow
        label="生成时机"
        hint={rowHint}
        disabled={off}
        value={settings.synthTiming}
        options={[
          { value: "auto", label: "自动", title: "翻译完马上生成" },
          { value: "manual", label: "手动", title: "我看过再生成" },
        ]}
        onChange={(value) => set("synthTiming", value)}
      />
      <SegmentedRow
        label="播放时机"
        hint={rowHint}
        disabled={off}
        value={settings.playTiming}
        options={[
          { value: "auto", label: "自动", title: "生成后立即播放" },
          { value: "manual", label: "手动", title: "我点了才播放" },
        ]}
        onChange={(value) => set("playTiming", value)}
      />
      {onMac ? (
        <p className="py-1 text-xs text-muted-foreground">在 Mac 上通话不经手机，语音直接进虚拟麦克风。</p>
      ) : (
        <>
          <SegmentedRow
            label="注入方式"
            hint={rowHint}
            disabled={off}
            value={settings.strategy}
            options={[
              { value: "keep-open", label: "整通", title: "整通电话保持" },
              { value: "per-utterance", label: "按句", title: "只在念的时候打开" },
            ]}
            onChange={(value) => set("strategy", value)}
          />
          <SwitchRow label="检测到通话自动开始" hint={rowHint} disabled={off} checked={settings.autoInject} onChange={(value) => set("autoInject", value)} />
        </>
      )}

      <div className={cn("mt-1 flex flex-col border-t pt-1", off && "opacity-50")} title={rowHint}>
        {enabled && status ? (
          <>
            <StatusRow name="引擎" state={ENGINE[status.engine.state]} message={status.engine.message} />
            {!onMac && (
              <>
                <StatusRow name="通话" state={CALL[status.call.state]} message={status.call.message} />
                <StatusRow name="注入" state={INJECTION[status.injection.state]} message={status.injection.message}>
                  {!settings.autoInject && (
                    <Button size="xs" variant="outline" onClick={() => void speakClient.setInjection(status.injection.state === "off").then(onStatus)}>
                      {status.injection.state === "off" ? "开始注入" : "停止注入"}
                    </Button>
                  )}
                </StatusRow>
              </>
            )}
          </>
        ) : (
          <p className={cn(ROW, enabled && error ? "text-destructive" : "text-muted-foreground")}>{enabled ? (error ?? "连接中…") : "未开启"}</p>
        )}
      </div>
      <TryRow settings={settings} output={onMac ? settings.macOutput : settings.output} disabled={off} onStatus={onStatus} />
    </SwitchGroup>
  )
}
