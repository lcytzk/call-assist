export interface MacApp {
  bundleId: string
  name: string
  pids: number[]
  outputting: boolean
}

export interface MacAppsResponse {
  apps: MacApp[]
  defaultBundlePrefix: string
}

export interface AudioDevice {
  uid: string
  name: string
  inputs: number
  outputs: number
  sampleRate: number
}

export interface AudioDevicesResponse {
  inputs: AudioDevice[]
  outputs: AudioDevice[]
  virtualMic: { installed: boolean; uid?: string; name?: string; installCommand: string; message?: string }
}

export type VirtualMicState = "off" | "starting" | "running" | "error"

export interface VirtualMicStatus {
  state: VirtualMicState
  config: { micUid?: string; outUid?: string }
  message?: string
  installCommand?: string
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  const data = (await response.json().catch(() => ({}))) as T & { error?: string }
  if (!response.ok) throw new Error(data.error ?? `请求失败（${response.status}）`)
  return data
}

export const macClient = {
  apps: () => call<MacAppsResponse>("/api/mac-apps"),
  devices: () => call<AudioDevicesResponse>("/api/audio-devices"),
  virtualMic: () => call<VirtualMicStatus>("/api/virtual-mic"),
  configureVirtualMic: (change: { micUid?: string; outUid?: string; active?: boolean }) =>
    call<VirtualMicStatus>("/api/virtual-mic", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }),
}
