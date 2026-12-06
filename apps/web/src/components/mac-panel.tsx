import { Button } from "@workspace/ui/components/button"
import { Check, Copy, RefreshCw } from "lucide-react"
import { useState } from "react"
import { SegmentedRow, SelectRow, StatusDot, SwitchGroup, SwitchRow } from "@/components/switch-rows"
import type { CallMode } from "@/lib/call-mode"
import { macAppOptions } from "@/lib/mac-apps"
import type { MacAppStatus } from "@/lib/mac-app-status"
import type { AudioDevicesResponse, MacApp, VirtualMicStatus } from "@/lib/mac-client"

const RECORDING_HINT = "录音中不能更改，停止后再改"
const NO_APP = ""
const NO_MIC = ""
const BLACKHOLE_DEFAULT = ""

export interface CallModeProps {
  mode: CallMode
  onModeChange: (mode: CallMode) => void
  /** Phone mode only: the Mac microphone goes into the phone call. */
  micToCall?: { on: boolean; onChange: (on: boolean) => void; deviceName?: string }
  mac: {
    apps: MacApp[]
    selected: string | undefined
    onSelect: (bundleId: string) => void
    onRefresh: () => void
    loading: boolean
    error: string | undefined
    status: MacAppStatus
  }
}

export function CallModeGroup({ recording, value }: { recording: boolean; value: CallModeProps }) {
  const locked = recording ? RECORDING_HINT : undefined
  const { mac } = value
  const selectedApp = mac.apps.find((app) => app.bundleId === mac.selected)
  const options = macAppOptions(mac.apps, mac.selected)
  return (
    <SwitchGroup title="通话方式">
      <SegmentedRow
        label="在哪里通话"
        hint={locked}
        disabled={recording}
        value={value.mode}
        options={[
          { value: "phone", label: "手机（USB）", title: "手机用 USB 连着电脑，在手机上打电话" },
          { value: "mac", label: "Mac 上的 app", title: "在这台 Mac 上用楽天 Link 桌面版等 app 打电话" },
        ]}
        onChange={value.onModeChange}
      />
      {value.mode === "phone" && value.micToCall && (
        <SwitchRow
          label="Mac 麦克风送进通话"
          hint="用这台 Mac 的麦克风当手机的话筒：你说的话直接进通话，卡住时在顶栏点静音，再用「代我说」"
          note={`请戴耳机，免得对方听到回声${value.micToCall.deviceName ? ` · 当前输入：${value.micToCall.deviceName}` : ""}`}
          checked={value.micToCall.on}
          onChange={value.micToCall.onChange}
        />
      )}
      {value.mode === "mac" && (
        <>
          <SelectRow
            label="对方声音来自"
            hint={locked}
            disabled={recording}
            value={mac.selected ?? NO_APP}
            groups={[{ options: mac.selected ? options : [{ value: NO_APP, label: options.length ? "选择通话 app…" : "没有出声的 app", disabled: true }, ...options] }]}
            status={mac.selected ? { tone: selectedApp?.outputting ? "ok" : "idle", text: selectedApp?.outputting ? "正在出声" : "没有在出声" } : undefined}
            note={mac.error}
            action={
              <Button variant="ghost" size="icon-sm" aria-label="刷新 app 列表" title="刷新 app 列表" disabled={recording || mac.loading} onClick={mac.onRefresh}>
                <RefreshCw className={mac.loading ? "animate-spin" : ""} aria-hidden />
              </Button>
            }
            onChange={mac.onSelect}
          />
          <p className="flex items-start gap-2 pb-1 text-xs" role="status">
            <span className="mt-1 flex"><StatusDot tone={mac.status.tone} /></span>
            <span className={mac.status.tone === "bad" ? "text-destructive" : "text-muted-foreground"}>{mac.status.text}</span>
          </p>
        </>
      )}
    </SwitchGroup>
  )
}

function copyText(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text)
  // plain-http pages (the LAN address) have no clipboard API
  const area = Object.assign(document.createElement("textarea"), { value: text })
  document.body.append(area)
  area.select()
  const copied = document.execCommand("copy")
  area.remove()
  return copied ? Promise.resolve() : Promise.reject(new Error("复制失败"))
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void copyText(command).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }, () => {})
  }
  return (
    <div className="mb-1 flex items-center gap-1.5 rounded-md bg-muted py-1 pr-1 pl-2">
      <code className="min-w-0 flex-1 text-xs break-all select-all">{command}</code>
      <Button variant="ghost" size="icon-sm" aria-label="复制安装命令" title="复制安装命令" onClick={copy}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </Button>
    </div>
  )
}

export interface VirtualMicProps {
  devices: AudioDevicesResponse | undefined
  error: string | undefined
  status: VirtualMicStatus | undefined
  micUid: string | undefined
  outUid: string | undefined
  active: boolean
  onMicChange: (uid: string) => void
  onOutChange: (uid: string) => void
  onActiveChange: (on: boolean) => void
  onRefresh: () => void
}

function micStatusLine(value: VirtualMicProps): { tone: "ok" | "busy" | "bad" | "idle"; text: string } {
  const { devices, status } = value
  if (!devices) return { tone: "idle", text: value.error ?? "检查中…" }
  if (!devices.virtualMic.installed) return { tone: "bad", text: devices.virtualMic.message ?? "需要安装 BlackHole" }
  if (status?.state === "error") return { tone: "bad", text: status.message ?? "混音出错" }
  if (status?.state === "running") return { tone: "ok", text: "BlackHole 已安装 · 混音中" }
  if (status?.state === "starting") return { tone: "busy", text: "BlackHole 已安装 · 启动中" }
  return { tone: "ok", text: "BlackHole 已安装 · 混音未开" }
}

export function VirtualMicGroup({ value }: { value: VirtualMicProps }) {
  const { devices } = value
  const line = micStatusLine(value)
  const installed = devices?.virtualMic.installed === true
  const noMic = devices !== undefined && devices.inputs.length === 0
  const blackHole = devices?.virtualMic
  const outputs = devices?.outputs ?? []
  const mixHint = !installed ? "先安装 BlackHole" : noMic ? "没有麦克风可以混进去" : "把你的麦克风和合成的日语一起送进虚拟麦克风；不开也会在念日语时自动启动"
  return (
    <SwitchGroup title="虚拟麦克风">
      <p className="flex items-start gap-2 py-1 text-sm" role="status">
        <span className="mt-1.5 flex"><StatusDot tone={line.tone} /></span>
        <span className={line.tone === "bad" ? "text-destructive" : undefined}>{line.text}</span>
      </p>
      {devices && !installed && <CopyCommand command={devices.virtualMic.installCommand} />}
      <SelectRow
        label="输出设备"
        hint="通话 app 的麦克风选它；默认 BlackHole"
        disabled={!installed}
        value={value.outUid ?? BLACKHOLE_DEFAULT}
        groups={[{ options: [{ value: BLACKHOLE_DEFAULT, label: blackHole?.name ? `${blackHole.name}（默认）` : "BlackHole（默认）" }, ...outputs.filter((device) => device.uid !== blackHole?.uid).map((device) => ({ value: device.uid, label: device.name }))] }]}
        onChange={value.onOutChange}
      />
      <SelectRow
        label="我的麦克风"
        hint="混进虚拟麦克风的真实麦克风"
        disabled={noMic || !devices}
        value={value.micUid ?? NO_MIC}
        groups={[{ options: noMic || !devices ? [{ value: NO_MIC, label: noMic ? "没有麦克风" : "检查中…", disabled: true }] : devices.inputs.map((device) => ({ value: device.uid, label: device.name })) }]}
        note={noMic ? "这台 Mac 没有可用的麦克风（Mac mini 没有内置麦克风）：接一个耳机或 USB 麦克风后点刷新" : undefined}
        action={
          <Button variant="ghost" size="icon-sm" aria-label="刷新设备" title="刷新设备" onClick={() => value.onRefresh()}>
            <RefreshCw aria-hidden />
          </Button>
        }
        onChange={value.onMicChange}
      />
      <SwitchRow label="混音" hint={mixHint} disabled={!installed || noMic} checked={value.active} onChange={value.onActiveChange} />
      <p className="pt-1 text-xs text-muted-foreground">楽天 Link 的麦克风选 BlackHole 2ch，扬声器选耳机。</p>
    </SwitchGroup>
  )
}
