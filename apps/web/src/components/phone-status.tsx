import type { AdbDevice, DevicesResponse } from "@api/types"
import { Button } from "@workspace/ui/components/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { RefreshCw, Smartphone, TriangleAlert, X } from "lucide-react"

interface Props {
  devices?: DevicesResponse
  loading: boolean
  fetchError?: string
  serial?: string
  onSerialChange(serial: string): void
  onRefresh(): void
}

export function describeDevice(device: AdbDevice): string {
  const model = device.model ?? device.serial
  return device.androidVersion ? `${model} · Android ${device.androidVersion}` : model
}

function problem(devices: DevicesResponse | undefined, fetchError: string | undefined): string | undefined {
  if (fetchError) return `读不到后端状态：${fetchError}`
  if (!devices) return undefined
  switch (devices.status) {
    case "adb_missing":
      return `没有找到 adb。${devices.adb.error ?? ""}`
    case "adb_error":
      return `adb 出错：${devices.adb.error ?? ""}`
    case "no_device":
      return "没有检测到手机：用 USB 线连上电脑，并在手机的开发者选项里打开「USB 调试」。"
    case "unauthorized":
      return "手机还没有授权这台电脑：在手机上点「允许 USB 调试」。"
    case "offline":
      return "手机处于离线状态：重新插拔 USB 线，或在手机上重新打开 USB 调试。"
    case "ready":
      return devices.scrcpy.available ? undefined : `没有可用的 scrcpy：${devices.scrcpy.error ?? ""}`
  }
}

function PhoneName({ devices, serial, onSerialChange }: Pick<Props, "devices" | "serial" | "onSerialChange">) {
  const ready = devices?.devices.filter((device) => device.state === "device") ?? []
  const current = ready.find((device) => device.serial === serial)

  if (ready.length > 1) {
    return (
      <Select
        value={current?.serial ?? null}
        onValueChange={(value) => value && onSerialChange(value)}
        items={Object.fromEntries(ready.map((device) => [device.serial, describeDevice(device)]))}
      >
        <SelectTrigger size="sm" className="min-w-0 max-w-56">
          <SelectValue placeholder="选择手机" />
        </SelectTrigger>
        <SelectContent>
          {ready.map((device) => (
            <SelectItem key={device.serial} value={device.serial}>
              {describeDevice(device)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }
  if (current) {
    return (
      <span className="min-w-0 truncate font-medium" title={`${describeDevice(current)} · SDK ${current.sdk ?? "?"} · 已授权`}>
        {describeDevice(current)}
      </span>
    )
  }
  return <span className="truncate text-muted-foreground">{devices ? (problem(devices, undefined) ? "手机未就绪" : "未连接手机") : "检查手机…"}</span>
}

/** The phone in one inline chip for the header. */
export function PhoneBadge({ devices, loading, serial, onSerialChange, onRefresh }: Omit<Props, "fetchError">) {
  const ready = devices?.devices.some((device) => device.state === "device" && device.serial === serial) ?? false
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-sm">
      <Smartphone className={ready ? "size-4 shrink-0 text-emerald-600 dark:text-emerald-400" : "size-4 shrink-0 text-muted-foreground"} aria-hidden />
      <PhoneName devices={devices} serial={serial} onSerialChange={onSerialChange} />
      <Button variant="ghost" size="icon-sm" onClick={onRefresh} disabled={loading} aria-label="刷新手机状态" title="手机状态会自动刷新">
        <RefreshCw className={loading ? "animate-spin" : ""} aria-hidden />
      </Button>
    </div>
  )
}

/** Slim alert rows for what keeps the phone from being used. */
export function PhoneAlerts({ devices, fetchError, serial }: Pick<Props, "devices" | "fetchError" | "serial">) {
  const current = devices?.devices.find((device) => device.state === "device" && device.serial === serial)
  const issue = problem(devices, fetchError)
  const tooOld = current?.sdk !== undefined && current.sdk < 30
  if (!issue && !tooOld) return null
  return (
    <div role="status" className="flex flex-col gap-0.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs leading-snug text-amber-800 dark:text-amber-200">
      {issue && (
        <p className="flex items-start gap-1.5">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{issue}</span>
        </p>
      )}
      {tooOld && (
        <p className="flex items-start gap-1.5 text-destructive">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          这台手机是 Android {current?.androidVersion}，scrcpy 的音频采集需要 Android 11 以上。
        </p>
      )}
    </div>
  )
}

/** Shown after the recording stopped by itself because the phone went away. */
export function PhoneLostNotice({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div role="status" className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs leading-snug text-amber-800 dark:text-amber-200">
      <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">手机已断开，已自动停止录音</span>
      <Button variant="ghost" size="icon-xs" aria-label="关闭提示" onClick={onDismiss}>
        <X aria-hidden />
      </Button>
    </div>
  )
}
