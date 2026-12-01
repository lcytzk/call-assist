import type { AdbDevice, DevicesResponse } from "@api/types"
import { Button } from "@workspace/ui/components/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { RefreshCw, Smartphone } from "lucide-react"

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

export function PhoneStatus({ devices, loading, fetchError, serial, onSerialChange, onRefresh }: Props) {
  const ready = devices?.devices.filter((device) => device.state === "device") ?? []
  const current = ready.find((device) => device.serial === serial)
  const issue = problem(devices, fetchError)
  const tooOld = current?.sdk !== undefined && current.sdk < 30

  return (
    <div className="flex flex-col gap-1.5 rounded-xl border bg-card px-3 py-2.5 text-sm">
      <div className="flex min-h-8 items-center gap-2">
        <Smartphone className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {ready.length > 1 ? (
          <Select
            value={current?.serial ?? null}
            onValueChange={(value) => value && onSerialChange(value)}
            items={Object.fromEntries(ready.map((device) => [device.serial, describeDevice(device)]))}
          >
            <SelectTrigger size="sm" className="min-w-0 flex-1">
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
        ) : (
          <div className="min-w-0 flex-1 truncate">
            {current ? (
              <>
                <span className="font-medium">{describeDevice(current)}</span>
                <span className="ml-2 text-muted-foreground">
                  SDK {current.sdk ?? "?"} · 已授权
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">{devices ? (problem(devices, fetchError) ? "手机未就绪" : "未连接手机") : "正在检查手机…"}</span>
            )}
          </div>
        )}
        <Button variant="ghost" size="icon-xs" onClick={onRefresh} disabled={loading} aria-label="刷新手机状态" title="手机状态会自动刷新">
          <RefreshCw className={loading ? "animate-spin" : ""} aria-hidden />
        </Button>
      </div>
      {issue && <p className="text-[0.8rem] leading-snug text-muted-foreground">{issue}</p>}
      {tooOld && (
        <p className="text-[0.8rem] leading-snug text-destructive">这台手机是 Android {current?.androidVersion}，scrcpy 的音频采集需要 Android 11 以上。</p>
      )}
    </div>
  )
}
