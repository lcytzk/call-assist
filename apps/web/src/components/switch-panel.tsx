import type { SpeakStatus } from "@api/speak/types"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogTitle } from "@workspace/ui/components/dialog"
import { cn } from "@workspace/ui/lib/utils"
import { PanelRightClose, SlidersHorizontal } from "lucide-react"
import type { ReactNode } from "react"
import { CallModeGroup, type CallModeProps, VirtualMicGroup, type VirtualMicProps } from "@/components/mac-panel"
import { SpeakSection } from "@/components/speak-panel"
import { SegmentedRow, SelectRow, StatusDot, SwitchGroup, SwitchRow } from "@/components/switch-rows"
import type { HealthStatus } from "@/lib/health"
import type { LocalModelItem } from "@/lib/local-models"
import { CHOICE_GROUPS, type ChoiceKey } from "@/lib/recognizers"
import type { SpeakModel } from "@/lib/speak-model"
import type { SpeakSettings } from "@/lib/speak-settings"

const RECORDING_HINT = "录音中不能更改，停止后再改"

type Provider = "deepseek" | "claude-os"
type TranslationSource = "sim" | "model" | "plamo"

export interface SwitchPanelProps {
  recording: boolean
  memory: { loaded: boolean; items: LocalModelItem[]; onLoadedChange: (loaded: boolean) => void }
  callMode: CallModeProps
  virtualMic: VirtualMicProps
  capture: {
    autoGain: boolean
    onAutoGainChange: (on: boolean) => void
    monitoring: boolean
    onMonitoringChange: (on: boolean) => void
    detailedWaveform: boolean
    onDetailedWaveformChange: (on: boolean) => void
  }
  other: {
    recognize: boolean
    onRecognizeChange: (on: boolean) => void
    choice: ChoiceKey
    onChoiceChange: (choice: ChoiceKey) => void
    status: HealthStatus
    localRecognizer: boolean
    gate: boolean
    onGateChange: (on: boolean) => void
  }
  mine: {
    enabled: boolean
    onEnabledChange: (on: boolean) => void
    mode: "realtime" | "utterance"
    onModeChange: (mode: "realtime" | "utterance") => void
    localRecognizer: boolean
    utteranceUnsupported: boolean
    utteranceUnsupportedHint: string
    gate: boolean
    onGateChange: (on: boolean) => void
    muteWhileOther: boolean
    onMuteWhileOtherChange: (on: boolean) => void
    dropEcho: boolean
    onDropEchoChange: (on: boolean) => void
    /** Only with 代我说日语 on: what the user speaks into the microphone. */
    language?: { value: "ja" | "zh"; onChange: (language: "ja" | "zh") => void; unsupportedHint?: string }
  }
  translation: {
    translates: boolean
    onTranslatesChange: (on: boolean) => void
    providerTranslates: boolean
    source: "model" | "plamo"
    onSourceChange: (source: "model" | "plamo") => void
    localStatus: HealthStatus
    serialLocal: boolean
    serialLocalAvailable: boolean
    onSerialLocalChange: (on: boolean) => void
    /** The reply model, shown here only while 建议回复 is off and this group is the one using it. */
    replyModel?: { provider: Provider; onProviderChange: (provider: Provider) => void; status: HealthStatus }
  }
  replies: {
    suggestReply: boolean
    onSuggestReplyChange: (on: boolean) => void
    provider: Provider
    onProviderChange: (provider: Provider) => void
    providerStatus: HealthStatus
    difficulty: "n5" | "n4"
    onDifficultyChange: (difficulty: "n5" | "n4") => void
  }
  speak: {
    micDeviceName?: string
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
    /** How many entries the prepared words give the local translator's glossary. */
    glossaryCount: number
  }
  experiments: { ordinaryCall: boolean; onOrdinaryCallChange: (on: boolean) => void }
}

type Part<K extends keyof SwitchPanelProps> = Pick<SwitchPanelProps, "recording"> & { value: SwitchPanelProps[K] }

function CaptureGroup({ value: c }: Part<"capture">) {
  return (
    <SwitchGroup title="采集">
      <SwitchRow label="自动放大" checked={c.autoGain} onChange={c.onAutoGainChange} />
      <SwitchRow label="监听" hint="在这台电脑上播放对方的声音" checked={c.monitoring} onChange={c.onMonitoringChange} />
      <SwitchRow label="详细波形" hint="只在详情窗口中显示，默认关闭以降低 CPU 占用" checked={c.detailedWaveform} onChange={c.onDetailedWaveformChange} />
    </SwitchGroup>
  )
}

function OtherGroup({ recording, value: o }: Part<"other">) {
  const locked = recording ? RECORDING_HINT : undefined
  return (
    <SwitchGroup title="对方识别">
      <SwitchRow label="识别" hint={locked} disabled={recording} checked={o.recognize} onChange={o.onRecognizeChange} />
      {o.recognize && (
        <>
          <SelectRow
            label="识别服务"
            hint={locked}
            disabled={recording}
            value={o.choice}
            groups={CHOICE_GROUPS.map((group) => ({ label: group.label, options: group.options.map((option) => ({ value: option.key, label: option.label })) }))}
            status={o.status}
            onChange={o.onChoiceChange}
          />
          <SwitchRow
            label="没说话时不上传"
            hint={o.localRecognizer ? "本地识别不上传声音" : (locked ?? "省识别费用，默认关")}
            disabled={recording || o.localRecognizer}
            checked={o.gate}
            onChange={o.onGateChange}
          />
        </>
      )}
    </SwitchGroup>
  )
}

function MineGroup({ recording, value: m }: Part<"mine">) {
  const locked = recording ? RECORDING_HINT : undefined
  const realtime = m.mode === "realtime"
  return (
    <SwitchGroup title="我的识别">
      <SwitchRow label="我的麦克风" hint={locked ?? "识别你说的日语，让建议回复知道你实际说了什么"} disabled={recording} checked={m.enabled} onChange={m.onEnabledChange} />
      {m.enabled && (
        <>
          <SegmentedRow
            label="识别方式"
            hint={locked ?? (m.localRecognizer ? "本地识别只有逐句，声音不发给云端" : m.utteranceUnsupported ? m.utteranceUnsupportedHint : undefined)}
            disabled={recording || m.localRecognizer}
            value={m.mode}
            options={[
              { value: "realtime", label: "实时", title: "边说边出字" },
              { value: "utterance", label: "逐句", title: m.utteranceUnsupported ? m.utteranceUnsupportedHint : "说完一句再识别，结果晚一点出现", disabled: m.utteranceUnsupported },
            ]}
            onChange={m.onModeChange}
          />
          {m.language && (
            <SegmentedRow
              label="识别语言"
              hint={locked ?? "中文：你说中文，由「代我说日语」翻成日语念给对方"}
              disabled={recording}
              value={m.language.value}
              options={[
                { value: "ja", label: "日语", title: "识别你说的日语" },
                { value: "zh", label: "中文", title: m.language.unsupportedHint ?? "识别你说的中文，交给「代我说日语」", disabled: Boolean(m.language.unsupportedHint) },
              ]}
              note={m.language.unsupportedHint}
              onChange={m.language.onChange}
            />
          )}
          <SwitchRow label="没说话时不上传" hint={!realtime ? "只在实时识别时有用" : (locked ?? "省识别费用，默认关")} disabled={recording || !realtime} checked={m.gate} onChange={m.onGateChange} />
          <SwitchRow
            label="对方说话时屏蔽我的麦克风"
            hint={locked ?? "手机外放对方的声音时，不让麦克风把它当成你说的；两人同时说话时你的话会丢，默认关"}
            disabled={recording}
            checked={m.muteWhileOther}
            onChange={m.onMuteWhileOtherChange}
          />
          <SwitchRow label="丢弃和对方重复的句子" hint={locked ?? "我这路识别出的句子和对方几秒内说的几乎一样时丢掉，默认关"} disabled={recording} checked={m.dropEcho} onChange={m.onDropEchoChange} />
        </>
      )}
    </SwitchGroup>
  )
}

function TranslationGroup({ recording, value: t }: Part<"translation">) {
  const source: TranslationSource = t.providerTranslates ? "sim" : t.source
  const modelLocked = t.providerTranslates || !t.translates
  return (
    <SwitchGroup title="对方翻译">
      <SwitchRow
        label="翻译"
        hint={t.providerTranslates ? "识别服务一并翻译（同传），这里不再翻译" : undefined}
        disabled={t.providerTranslates}
        checked={t.translates}
        onChange={t.onTranslatesChange}
      />
      {(t.translates || t.providerTranslates) && (
        <>
          <SegmentedRow<TranslationSource>
            label="来源"
            hint={t.providerTranslates ? "同传：中文由识别服务给" : undefined}
            value={source}
            options={[
              { value: "sim", label: "同传自带", title: "识别服务同时给出中文", disabled: !t.providerTranslates },
              { value: "model", label: "云端模型", title: "用「建议回复」的模型翻译", disabled: modelLocked },
              { value: "plamo", label: "本地 PLaMo", title: `这台 Mac 上翻译（${t.localStatus.text}）`, disabled: modelLocked },
            ]}
            onChange={(value) => value !== "sim" && t.onSourceChange(value)}
          />
          {t.source === "model" && !t.providerTranslates && t.replyModel && (
            <ProviderRow provider={t.replyModel.provider} onChange={t.replyModel.onProviderChange} status={t.replyModel.status} label="云端模型" />
          )}
          {t.source === "plamo" && !t.providerTranslates && (
            <p className="-mt-1 flex items-center gap-2 pb-1 text-xs text-muted-foreground">
              <StatusDot tone={t.localStatus.tone} />
              本地 PLaMo：{t.localStatus.text}
            </p>
          )}
          <SwitchRow
            label="识别和翻译排队"
            hint={recording ? RECORDING_HINT : t.serialLocalAvailable ? "一次只跑一个，翻译优先，避免抢 GPU" : "需要识别用本地 Qwen3-ASR、翻译用本地 PLaMo"}
            disabled={recording || !t.serialLocalAvailable}
            checked={t.serialLocal && t.serialLocalAvailable}
            onChange={t.onSerialLocalChange}
          />
        </>
      )}
    </SwitchGroup>
  )
}

function ProviderRow({ provider, onChange, status, label }: { provider: Provider; onChange: (provider: Provider) => void; status: HealthStatus; label: string }) {
  return (
    <SegmentedRow<Provider>
      label={label}
      hint="翻译对方的话用的模型，和「建议回复」的回复模型是同一个"
      value={provider}
      note={status.tone === "bad" ? status.text : undefined}
      options={[
        { value: "deepseek", label: "DeepSeek", title: "需要 API key，回复快" },
        { value: "claude-os", label: "Claude", title: "走 OS 里的 Claude 订阅，不需要 key" },
      ]}
      onChange={onChange}
    />
  )
}

function RepliesGroup({ value: r }: Part<"replies">) {
  const notFine = r.providerStatus.tone === "bad"
  return (
    <SwitchGroup title="建议回复">
      <SwitchRow label="建议回复" checked={r.suggestReply} onChange={r.onSuggestReplyChange} />
      {r.suggestReply && (
        <>
          <SegmentedRow<Provider>
            label="回复模型"
            hint="翻译用模型时也是它"
            value={r.provider}
            note={notFine ? r.providerStatus.text : undefined}
            options={[
              { value: "deepseek", label: "DeepSeek", title: "需要 API key，回复快" },
              { value: "claude-os", label: "Claude", title: "走 OS 里的 Claude 订阅，不需要 key" },
            ]}
            onChange={r.onProviderChange}
          />
          <SegmentedRow
            label="回复难度"
            value={r.difficulty}
            options={[
              { value: "n5", label: "N5", title: "最简单" },
              { value: "n4", label: "N4", title: "简单" },
            ]}
            onChange={r.onDifficultyChange}
          />
        </>
      )}
    </SwitchGroup>
  )
}

function ExperimentGroup({ recording, value }: Part<"experiments">) {
  return (
    <SwitchGroup title="实验">
      <SwitchRow
        label="普通电话"
        hint={recording ? RECORDING_HINT : "只录手机自带拨号打的电话，这台手机还没验证过；关闭时录的是「手机声音」（楽天 Link 等网络电话、手机里的视频）"}
        note="未验证"
        disabled={recording}
        checked={value.ordinaryCall}
        onChange={value.onOrdinaryCallChange}
      />
    </SwitchGroup>
  )
}

export function MemoryGroup({ recording, value }: Part<"memory">) {
  const { loaded, items, onLoadedChange } = value
  const empty = items.length === 0
  const unloadLocked = loaded && recording
  const hint = empty
    ? "当前设置没有用到本地模型（识别、翻译、代我说都没选本机模型）"
    : unloadLocked
      ? "已载入；录音中不能卸载，停止后再卸载"
      : loaded
        ? "已载入，空闲时也占内存；不用时点「卸载本地模型」"
        : "未载入，不占本地内存；开始录音前先载入，否则本地识别 / 翻译会失败"
  return (
    <SwitchGroup title="内存">
      <div className="flex min-h-8 items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm">本地模型</p>
          <p className="text-xs leading-snug text-muted-foreground">{hint}</p>
        </div>
        <Button size="sm" variant={loaded ? "outline" : "default"} disabled={empty || unloadLocked} onClick={() => onLoadedChange(!loaded)}>
          {loaded ? "卸载本地模型" : "载入本地模型"}
        </Button>
      </div>
      {!empty && (
        <ul className="mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground" aria-live="polite">
          {items.map((item) => (
            <li key={item.key} className="flex min-w-0 items-center gap-1.5" title={item.detail}>
              <StatusDot tone={item.status.tone} title={item.status.text} />
              <span className="shrink-0">{item.label}</span>
              <span className="min-w-0 truncate">{item.status.text}</span>
              {item.detail && <span className="ml-auto shrink-0 tabular-nums">{item.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </SwitchGroup>
  )
}

/** The groups follow the pipeline, from capture to the last stage. */
export function SwitchPanelBody(props: SwitchPanelProps) {
  const { recording } = props
  return (
    <div className="flex flex-col">
      {recording && <p className="pb-1 text-xs text-muted-foreground">录音中，灰色的开关停止后才能改。</p>}
      <MemoryGroup recording={recording} value={props.memory} />
      <CallModeGroup recording={recording} value={props.callMode} />
      <CaptureGroup recording={recording} value={props.capture} />
      <OtherGroup recording={recording} value={props.other} />
      <MineGroup recording={recording} value={props.mine} />
      <TranslationGroup recording={recording} value={props.translation} />
      <RepliesGroup recording={recording} value={props.replies} />
      <SpeakSection {...props.speak} mode={props.callMode.mode} />
      {props.callMode.mode === "mac" ? <VirtualMicGroup value={props.virtualMic} /> : <ExperimentGroup recording={recording} value={props.experiments} />}
    </div>
  )
}

/** Desktop dock: a fixed-width card that scrolls inside, or a slim rail when folded. */
export function SwitchDock({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  if (!open) {
    return (
      <aside className="flex w-9 shrink-0 flex-col items-center rounded-xl border bg-card py-1.5">
        <Button variant="ghost" size="icon-sm" aria-label="展开开关面板" title="展开开关面板" onClick={() => onOpenChange(true)}>
          <SlidersHorizontal aria-hidden />
        </Button>
        <span className="mt-2 text-xs tracking-widest text-muted-foreground [writing-mode:vertical-rl]">开关</span>
      </aside>
    )
  }
  return (
    <aside aria-label="开关" className={cn("flex w-80 shrink-0 flex-col overflow-hidden rounded-xl border bg-card")}>
      <div className="flex shrink-0 items-center gap-1.5 border-b py-1 pr-1 pl-3">
        <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
        <h2 className="flex-1 text-sm font-medium">开关</h2>
        <Button variant="ghost" size="icon-sm" aria-label="收起开关面板" title="收起开关面板" onClick={() => onOpenChange(false)}>
          <PanelRightClose aria-hidden />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-1">{children}</div>
    </aside>
  )
}

export function SwitchSheet({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-0 left-0 h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 gap-1 rounded-none border-0 px-4 py-3">
        <DialogTitle>开关</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  )
}
