import type { LocalTtsState } from "@api/local-tts/types"
import type { InjectionState, PlayResult, SpeakStatus } from "@api/speak/types"
import { Button } from "@workspace/ui/components/button"
import { Switch } from "@workspace/ui/components/switch"
import { cn } from "@workspace/ui/lib/utils"
import { ChevronDown, Volume2 } from "lucide-react"
import { type ReactNode, useState } from "react"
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

interface Props {
  enabled: boolean
  onEnabledChange: (enabled: boolean) => void
  settings: SpeakSettings
  onSettingsChange: (settings: SpeakSettings) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  status: SpeakStatus | undefined
  error: string | undefined
  onStatus: (status: SpeakStatus) => void
  /** Groups of the next batch (Chinese recognition, translation) go here. */
  extraGroups?: ReactNode
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col rounded-lg border bg-background/50 px-2.5 py-1.5">
      <h3 className="mb-0.5 text-[11px] font-medium tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </div>
  )
}

const ROW = "flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs"

function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className={ROW}>
      <span>{label}</span>
      <Switch size="sm" checked={checked} onCheckedChange={onChange} />
    </label>
  )
}

function SegmentedRow<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return (
    <div className={ROW}>
      <span>{label}</span>
      <div role="radiogroup" aria-label={label} className="flex h-6 overflow-hidden rounded-md border">
        {options.map(([option, text]) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={option === value}
            onClick={() => onChange(option)}
            className={cn("px-2 whitespace-nowrap not-last:border-r focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", option === value ? "bg-primary text-primary-foreground" : "hover:bg-muted")}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

function StatusRow({ name, state, message, children }: { name: string; state: [string, Tone]; message?: string; children?: ReactNode }) {
  return (
    <div className={cn(ROW, "flex-nowrap justify-start")}>
      <span className="w-8 shrink-0 text-muted-foreground">{name}</span>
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

function Summary({ status, error }: { status: SpeakStatus | undefined; error: string | undefined }) {
  if (error) return <span className="min-w-0 truncate text-xs text-destructive">{error}</span>
  if (!status) return <span className="text-xs text-muted-foreground">连接中…</span>
  const parts: [string, [string, Tone]][] = [["引擎", ENGINE[status.engine.state]], ["通话", CALL[status.call.state]], ["注入", INJECTION[status.injection.state]]]
  return (
    <span className="flex min-w-0 items-center gap-3 overflow-hidden text-xs whitespace-nowrap">
      {parts.map(([name, [text, tone]]) => (
        <span key={name} className="flex items-center gap-1">
          <span className={cn("size-2 rounded-full", DOT[tone])} aria-hidden />
          <span className="text-muted-foreground">{name}</span>
          {text}
        </span>
      ))}
    </span>
  )
}

function TryRow({ settings, onStatus }: { settings: SpeakSettings; onStatus: (status: SpeakStatus) => void }) {
  const [text, setText] = useState(TRY_SENTENCE)
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<{ id: string; durationMs: number; synthMs: number }>()
  const [played, setPlayed] = useState<PlayResult>()
  const [error, setError] = useState<string>()

  const play = async (id: string) => {
    setPlayed(await speakClient.play(id, settings.output))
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
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <input lang="ja" value={text} onChange={(event) => setText(event.target.value)} aria-label="试一句的日语" className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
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
    </div>
  )
}

export function SpeakPanel({ enabled, onEnabledChange, settings, onSettingsChange, open, onOpenChange, status, error, onStatus, extraGroups }: Props) {
  const set = <K extends keyof SpeakSettings>(key: K, value: SpeakSettings[K]) => onSettingsChange({ ...settings, [key]: value })
  const expanded = open && enabled

  return (
    <section aria-label="代我说日语" className="shrink-0 rounded-xl border bg-card px-3 py-1.5 shadow-sm">
      <header className="flex min-h-7 items-center gap-2">
        <Volume2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="shrink-0 text-sm font-medium">代我说日语</h2>
        {enabled && !expanded && <Summary status={status} error={error} />}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {enabled && (
            <button type="button" aria-expanded={expanded} aria-label={expanded ? "收起" : "展开"} onClick={() => onOpenChange(!open)} className="grid size-6 place-items-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <ChevronDown className={cn("size-4 transition-transform", expanded && "rotate-180")} aria-hidden />
            </button>
          )}
          <Switch size="sm" aria-label="代我说日语" checked={enabled} onCheckedChange={onEnabledChange} />
        </div>
      </header>
      {expanded && (
        <div className="mt-1.5 grid max-h-[46svh] grid-cols-[repeat(auto-fit,minmax(17rem,1fr))] gap-2 overflow-y-auto border-t pt-2 pb-1">
          <Group title="输出">
            <SegmentedRow label="输出到" value={settings.output} options={[["phone", "发给手机（注入通话）"], ["mac", "Mac 本机播放"]]} onChange={(value) => set("output", value)} />
          </Group>
          <Group title="语音">
            <SwitchRow label="生成语音" checked={settings.synthesize} onChange={(value) => set("synthesize", value)} />
            <SwitchRow label="预热引擎" checked={settings.prewarm} onChange={(value) => set("prewarm", value)} />
            <SegmentedRow label="生成时机" value={settings.synthTiming} options={[["auto", "翻译完马上生成"], ["manual", "我看过再生成"]]} onChange={(value) => set("synthTiming", value)} />
            <SegmentedRow label="播放时机" value={settings.playTiming} options={[["auto", "生成后立即播放"], ["manual", "我点了才播放"]]} onChange={(value) => set("playTiming", value)} />
          </Group>
          <Group title="注入">
            <SegmentedRow label="注入方式" value={settings.strategy} options={[["keep-open", "整通电话保持"], ["per-utterance", "只在念的时候打开"]]} onChange={(value) => set("strategy", value)} />
            <SwitchRow label="检测到通话自动开始" checked={settings.autoInject} onChange={(value) => set("autoInject", value)} />
          </Group>
          <Group title="状态">
            {status ? (
              <>
                <StatusRow name="引擎" state={ENGINE[status.engine.state]} message={status.engine.message} />
                <StatusRow name="通话" state={CALL[status.call.state]} message={status.call.message} />
                <StatusRow name="注入" state={INJECTION[status.injection.state]} message={status.injection.message}>
                  {!settings.autoInject && (
                    <Button size="xs" variant="outline" onClick={() => void speakClient.setInjection(status.injection.state === "off").then(onStatus)}>
                      {status.injection.state === "off" ? "开始注入" : "停止注入"}
                    </Button>
                  )}
                </StatusRow>
              </>
            ) : (
              <p className={cn(ROW, error ? "text-destructive" : "text-muted-foreground")}>{error ?? "连接中…"}</p>
            )}
          </Group>
          {extraGroups}
          <Group title="试一句">
            <TryRow settings={settings} onStatus={onStatus} />
          </Group>
        </div>
      )}
    </section>
  )
}
