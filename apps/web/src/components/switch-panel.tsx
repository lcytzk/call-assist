import type { SpeakStatus } from "@api/speak/types"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogTitle } from "@workspace/ui/components/dialog"
import { cn } from "@workspace/ui/lib/utils"
import { PanelRightClose, SlidersHorizontal } from "lucide-react"
import type { ReactNode } from "react"
import { SpeakSection } from "@/components/speak-panel"
import { SegmentedRow, SwitchGroup, SwitchRow } from "@/components/switch-rows"
import type { SpeakSettings } from "@/lib/speak-settings"

const RECORDING_HINT = "录音中不能更改，停止后再改"

export interface SwitchPanelProps {
  recording: boolean
  call: { recognize: boolean; onRecognizeChange: (on: boolean) => void; autoGain: boolean; onAutoGainChange: (on: boolean) => void; monitoring: boolean; onMonitoringChange: (on: boolean) => void }
  recognition: {
    localRecognizer: boolean
    translateOption: boolean
    translate: boolean
    onTranslateChange: (on: boolean) => void
    otherGate: boolean
    onOtherGateChange: (on: boolean) => void
    micEnabled: boolean
    onMicEnabledChange: (on: boolean) => void
    micMode: "realtime" | "utterance"
    onMicModeChange: (mode: "realtime" | "utterance") => void
    utteranceUnsupported: boolean
    utteranceUnsupportedHint: string
    micGate: boolean
    onMicGateChange: (on: boolean) => void
  }
  replies: {
    translates: boolean
    providerTranslates: boolean
    providerTranslatesNote: string
    onTranslatesChange: (on: boolean) => void
    suggestReply: boolean
    onSuggestReplyChange: (on: boolean) => void
  }
  speak: {
    enabled: boolean
    onEnabledChange: (enabled: boolean) => void
    settings: SpeakSettings
    onSettingsChange: (settings: SpeakSettings) => void
    status: SpeakStatus | undefined
    error: string | undefined
    onStatus: (status: SpeakStatus) => void
  }
  experiments: { ordinaryCall: boolean; onOrdinaryCallChange: (on: boolean) => void }
}

function CallGroup({ recording, call }: Pick<SwitchPanelProps, "recording" | "call">) {
  return (
    <SwitchGroup title="通话">
      <SwitchRow label="识别" hint={recording ? RECORDING_HINT : undefined} disabled={recording} checked={call.recognize} onChange={call.onRecognizeChange} />
      <SwitchRow label="自动放大" checked={call.autoGain} onChange={call.onAutoGainChange} />
      <SwitchRow label="监听" hint="在这台电脑上播放对方的声音" checked={call.monitoring} onChange={call.onMonitoringChange} />
    </SwitchGroup>
  )
}

function RecognitionGroup({ recording, recognition: r }: Pick<SwitchPanelProps, "recording" | "recognition">) {
  const hint = recording ? RECORDING_HINT : undefined
  const micOn = r.micEnabled
  const realtime = r.micMode === "realtime"
  return (
    <SwitchGroup title="识别">
      <SwitchRow
        label="对方：没说话时不上传"
        hint={r.localRecognizer ? "本地识别不上传声音" : (hint ?? "省识别费用，默认关")}
        disabled={recording || r.localRecognizer}
        checked={r.otherGate}
        onChange={r.onOtherGateChange}
      />
      <SwitchRow
        label="同时翻译成中文"
        hint={r.translateOption ? (hint ?? "由识别服务一并翻译，默认关") : "当前识别服务没有这个选项"}
        disabled={recording || !r.translateOption}
        checked={r.translate}
        onChange={r.onTranslateChange}
      />
      <SwitchRow label="我的麦克风" hint={hint ?? "识别你说的日语，让建议回复知道你实际说了什么"} disabled={recording} checked={micOn} onChange={r.onMicEnabledChange} />
      <SegmentedRow
        label="麦克风识别方式"
        hint={!micOn ? "先打开「我的麦克风」" : (hint ?? (r.localRecognizer ? "本地识别只有逐句，声音不发给云端" : r.utteranceUnsupported ? r.utteranceUnsupportedHint : undefined))}
        disabled={recording || !micOn || r.localRecognizer}
        value={r.micMode}
        options={[
          { value: "realtime", label: "实时", title: "边说边出字" },
          { value: "utterance", label: "逐句", title: r.utteranceUnsupported ? r.utteranceUnsupportedHint : "说完一句再识别，结果晚一点出现", disabled: r.utteranceUnsupported },
        ]}
        onChange={r.onMicModeChange}
      />
      <SwitchRow
        label="我的麦克风：没说话时不上传"
        hint={!micOn ? "先打开「我的麦克风」" : !realtime ? "只在实时识别时有用" : (hint ?? "省识别费用，默认关")}
        disabled={recording || !micOn || !realtime}
        checked={r.micGate}
        onChange={r.onMicGateChange}
      />
    </SwitchGroup>
  )
}

function RepliesGroup({ replies: r }: Pick<SwitchPanelProps, "replies">) {
  return (
    <SwitchGroup title="翻译与回复">
      <SwitchRow label="翻译" hint={r.providerTranslates ? r.providerTranslatesNote : undefined} disabled={r.providerTranslates} note={r.providerTranslates ? r.providerTranslatesNote : undefined} checked={r.translates} onChange={r.onTranslatesChange} />
      <SwitchRow label="建议回复" checked={r.suggestReply} onChange={r.onSuggestReplyChange} />
    </SwitchGroup>
  )
}

function ExperimentGroup({ recording, experiments }: Pick<SwitchPanelProps, "recording" | "experiments">) {
  return (
    <SwitchGroup title="实验">
      <SwitchRow
        label="普通电话"
        hint={recording ? RECORDING_HINT : "只录手机自带拨号打的电话，这台手机还没验证过；关闭时录的是「手机声音」（楽天 Link 等网络电话、手机里的视频）"}
        note="未验证"
        disabled={recording}
        checked={experiments.ordinaryCall}
        onChange={experiments.onOrdinaryCallChange}
      />
    </SwitchGroup>
  )
}

export function SwitchPanelBody(props: SwitchPanelProps) {
  const { speak } = props
  return (
    <div className="flex flex-col">
      {props.recording && <p className="pb-1 text-xs text-muted-foreground">录音中，灰色的开关停止后才能改。</p>}
      <CallGroup recording={props.recording} call={props.call} />
      <RecognitionGroup recording={props.recording} recognition={props.recognition} />
      <RepliesGroup replies={props.replies} />
      <SpeakSection {...speak} />
      <ExperimentGroup recording={props.recording} experiments={props.experiments} />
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
