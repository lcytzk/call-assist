import { useEffect, useState } from "react"

export interface AudioInput {
  deviceId: string
  label: string
}

/** Labels stay empty until the page has had microphone permission once. */
export function useAudioInputs(): AudioInput[] {
  const [inputs, setInputs] = useState<AudioInput[]>([])
  useEffect(() => {
    const devices = navigator.mediaDevices
    if (!devices?.enumerateDevices) return
    let cancelled = false
    const refresh = async () => {
      const all = await devices.enumerateDevices().catch(() => [])
      if (cancelled) return
      setInputs(
        all
          .filter((device) => device.kind === "audioinput" && device.deviceId !== "default" && device.deviceId !== "communications")
          .map((device, index) => ({ deviceId: device.deviceId, label: device.label || `麦克风 ${index + 1}` })),
      )
    }
    void refresh()
    devices.addEventListener("devicechange", refresh)
    return () => {
      cancelled = true
      devices.removeEventListener("devicechange", refresh)
    }
  }, [])
  return inputs
}
