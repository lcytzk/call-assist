import { useCallback, useEffect, useState } from "react"

export interface MicDevice {
  deviceId: string
  label: string
}

export function useMicDevices() {
  const [mics, setMics] = useState<MicDevice[]>([])
  const [labelsHidden, setLabelsHidden] = useState(false)

  const refresh = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return
    const all = await navigator.mediaDevices.enumerateDevices()
    const inputs = all.filter((device) => device.kind === "audioinput")
    setLabelsHidden(inputs.length > 0 && inputs.every((device) => !device.label))
    setMics(inputs.map((device, index) => ({ deviceId: device.deviceId, label: device.label || `输入设备 ${index + 1}` })))
  }, [])

  /** Browsers only show device names after the microphone permission has been granted once. */
  const grantAccess = useCallback(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    stream.getTracks().forEach((track) => track.stop())
    await refresh()
  }, [refresh])

  useEffect(() => {
    const first = setTimeout(refresh, 0)
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh)
    return () => {
      clearTimeout(first)
      navigator.mediaDevices?.removeEventListener?.("devicechange", refresh)
    }
  }, [refresh])

  return { mics, labelsHidden, refresh, grantAccess }
}
