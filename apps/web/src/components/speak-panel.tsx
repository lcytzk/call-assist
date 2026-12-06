import type { LocalTtsState } from "@api/local-tts/types"
import type { InjectionState, PlayResult, SpeakOutput, SpeakStatus } from "@api/speak/types"
import { Button } from "@workspace/ui/components/button"
import { cn } from "@workspace/ui/lib/utils"
import { ChevronDown } from "lucide-react"
import { type ReactNode, useState } from "react"
import { SegmentedRow, SwitchGroup, SwitchRow } from "@/components/switch-rows"
import { LOADING_TEXT, NOT_LOADED_TEXT } from "@/lib/on-demand"
import { type CallMode, MAC_OUTPUT_OPTIONS, speakOutputFor } from "@/lib/call-mode"
import type { HealthStatus } from "@/lib/health"
import { speakClient } from "@/lib/speak-client"
import { EXAMPLES_PLACEHOLDER, parseExamples, type PlamoSpeakSettings } from "@/lib/plamo-speak"
import { SPEAK_MODELS, type SpeakModel } from "@/lib/speak-model"
import type { LeadIn, SpeakSettings } from "@/lib/speak-settings"

type Tone = "ok" | "busy" | "bad" | "idle"

const ENGINE: Record<LocalTtsState, [string, Tone]> = {
  "not-installed": ["未安装", "bad"],
  stopped: ["未启动", "idle"],
  starting: ["启动中", "busy"],
  ready: ["就绪", "ok"],
  error: ["出错", "bad"],
}
function engineText(state: LocalTtsState, onDemand: boolean | undefined): [string, Tone] {
  if (onDemand && state === "stopped") return [NOT_LOADED_TEXT, "idle"]
  if (onDemand && state === "starting") return [LOADING_TEXT, "busy"]
  return ENGINE[state]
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

function TryRow({ settings, output, onStatus }: { settings: SpeakSettings; output: SpeakOutput; onStatus: (status: SpeakStatus) => void }) {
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
      const result = await speakClient.synthesize(text, settings.leadIn)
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
    <fieldset className="flex min-w-0 flex-col gap-1 py-1">
      <legend className="mb-0.5 px-0 text-xs text-muted-foreground">试一句</legend>
      <div className="flex items-center gap-1.5">
        <input
          lang="ja"
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label="试一句的日语"
          className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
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
        <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {made && `合成 ${made.synthMs} ms · 时长 ${made.durationMs} ms`}
          {played?.startMs !== undefined && ` · 发送 ${played.startMs} ms`}
          {played && (
            <span className={played.status === "playing" ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}>
              {" "}
              · {played.status === "playing" ? "已发出" : (played.message ?? played.status)}
            </span>
          )}
          {error && <span className="text-destructive">{error}</span>}
        </p>
      )}
    </fieldset>
  )
}

function ExamplesRow({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false)
  const count = parseExamples(value).length
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(ROW, "w-full justify-between outline-none focus-visible:ring-2 focus-visible:ring-ring")} title="每行一对「中文 = 日语」，作为示范交给本地翻译，最多 8 条">
        <span>示范例句</span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          {count > 0 ? `${count} 条` : "无"}
          <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
        </span>
      </button>
      {open && (
        <textarea
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={EXAMPLES_PLACEHOLDER}
          aria-label="示范例句"
          rows={4}
          className="mb-1 w-full resize-y rounded-lg border bg-transparent px-2 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      )}
    </div>
  )
}

/** The local PLaMo's own translation parameters; they mean nothing to the cloud models. */
function PlamoRows({ settings, onChange, glossaryCount }: { settings: PlamoSpeakSettings; onChange: (settings: PlamoSpeakSettings) => void; glossaryCount: number }) {
  const set = <K extends keyof PlamoSpeakSettings>(key: K, value: PlamoSpeakSettings[K]) => onChange({ ...settings, [key]: value })
  return (
    <>
      <SegmentedRow<PlamoSpeakSettings["form"]>
        label="语体"
        hint={settings.easy ? "简单日语不能指定语体" : "默认：交给模型；礼貌：です・ます；普通：だ・である"}
        disabled={settings.easy}
        value={settings.form}
        options={[
          { value: "default", label: "默认" },
          { value: "polite", label: "礼貌" },
          { value: "plain", label: "普通" },
        ]}
        onChange={(value) => set("form", value)}
      />
      <SwitchRow label="简单日语" hint="翻成更简单的日语（ja-easy）" checked={settings.easy} onChange={(value) => set("easy", value)} />
      <SwitchRow label="通话主题作背景" hint="把本次通话主题交给模型当背景，帮它选对用词" checked={settings.useTopic} onChange={(value) => set("useTopic", value)} />
      <SwitchRow
        label="预习单词作术语表"
        hint="预习单词里的词（中文 → 日语）当术语表，翻译时照这个说"
        note={glossaryCount > 0 ? `${glossaryCount} 条` : undefined}
        checked={settings.useGlossary}
        onChange={(value) => set("useGlossary", value)}
      />
      <ExamplesRow value={settings.examples} onChange={(value) => set("examples", value)} />
    </>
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
  model: SpeakModel
  onModelChange: (model: SpeakModel) => void
  modelStatus: HealthStatus
  glossaryCount: number
  mode: CallMode
  micDeviceName?: string
  onDemand?: boolean
}

export function SpeakSection({ enabled, onEnabledChange, settings, onSettingsChange, status, error, onStatus, model, onModelChange, modelStatus, glossaryCount, mode, micDeviceName, onDemand }: Props) {
  const set = <K extends keyof SpeakSettings>(key: K, value: SpeakSettings[K]) => onSettingsChange({ ...settings, [key]: value })
  const onMac = mode === "mac"

  return (
    <SwitchGroup title="代我说日语">
      <SwitchRow label="启用" checked={enabled} onChange={onEnabledChange} />
      {enabled && (
        <>
          {onMac ? (
            <SegmentedRow label="输出到" value={settings.macOutput} options={MAC_OUTPUT_OPTIONS} onChange={(value) => set("macOutput", value)} />
          ) : (
            <SwitchRow label="发给对方（手机）" hint="念的时候 Mac 一定会放；打开时同时注入手机通话，对方也听得到。没在通话就只在 Mac 上放" checked={settings.toPhone} onChange={(value) => set("toPhone", value)} />
          )}
          <SwitchRow label="生成语音" checked={settings.synthesize} onChange={(value) => set("synthesize", value)} />
          <SwitchRow label="说完自动翻译" hint="用中文说完一句马上翻成日语；关了就先放成草稿，点「翻译」才翻" checked={settings.autoTranslate} onChange={(value) => set("autoTranslate", value)} />
          <SwitchRow label="回译中文" hint="在日语下面显示它的中文意思，用来核对" checked={settings.backTranslate} onChange={(value) => set("backTranslate", value)} />
          <SegmentedRow<SpeakModel>
            label="翻译模型"
            hint="把你说的中文翻成日语用的模型，和「建议回复」的回复模型各选各的"
            value={model}
            note={model === "plamo" ? `本地 PLaMo：${modelStatus.text}` : modelStatus.tone === "bad" ? modelStatus.text : undefined}
            options={SPEAK_MODELS.map(({ id, label, title }) => ({ value: id, label, title }))}
            onChange={onModelChange}
          />
          {model === "plamo" && <PlamoRows settings={settings.plamo} onChange={(plamo) => set("plamo", plamo)} glossaryCount={glossaryCount} />}
          {settings.synthesize && (
            <SegmentedRow<`${LeadIn}`>
              label="开头留白"
              hint="语音前先留一段静音；蓝牙耳机醒得慢，开头几个音会被吞掉时调大"
              value={`${settings.leadIn}` as `${LeadIn}`}
              options={[
                { value: "0.1", label: "0.1 秒" },
                { value: "0.3", label: "0.3 秒" },
                { value: "0.5", label: "0.5 秒" },
              ]}
              onChange={(value) => set("leadIn", Number(value) as LeadIn)}
            />
          )}
          <SwitchRow label="预热引擎" hint={onDemand ? "「本地模型只在通话时载入」开着，引擎随通话载入，这一项不起作用" : undefined} disabled={onDemand} checked={settings.prewarm} onChange={(value) => set("prewarm", value)} />
          <SegmentedRow
            label="生成时机"
            value={settings.synthTiming}
            options={[
              { value: "auto", label: "自动", title: "翻译完马上生成" },
              { value: "manual", label: "手动", title: "我看过再生成" },
            ]}
            onChange={(value) => set("synthTiming", value)}
          />
          <SegmentedRow
            label="播放时机"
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
                value={settings.strategy}
                options={[
                  { value: "keep-open", label: "整通", title: "整通电话保持" },
                  { value: "per-utterance", label: "按句", title: "只在念的时候打开" },
                ]}
                onChange={(value) => set("strategy", value)}
              />
              {settings.strategy === "keep-open" ? (
                <>
                  <p className="py-1 text-xs text-amber-700 dark:text-amber-400">通话中手机自己的麦克风会被替换，你的声音只走 Mac 麦克风</p>
                  <p className="py-1 text-xs text-muted-foreground">请戴耳机，免得对方听到回声{micDeviceName ? ` · 当前输入：${micDeviceName}` : ""}</p>
                </>
              ) : (
                <p className="py-1 text-xs text-muted-foreground">按句：念的时候才接入，其余时间用手机自己的麦克风，不送 Mac 麦克风</p>
              )}
              <SwitchRow label="检测到通话自动开始" checked={settings.autoInject} onChange={(value) => set("autoInject", value)} />
            </>
          )}

          <div className="mt-1 flex flex-col border-t pt-1">
            {status ? (
              <>
                <StatusRow name="引擎" state={engineText(status.engine.state, onDemand)} message={status.engine.message} />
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
              <p className={cn(ROW, error ? "text-destructive" : "text-muted-foreground")}>{error ?? "连接中…"}</p>
            )}
          </div>
          <TryRow settings={settings} output={speakOutputFor(mode, settings)} onStatus={onStatus} />
        </>
      )}
    </SwitchGroup>
  )
}
