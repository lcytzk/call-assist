import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"

export const BLACKHOLE_INSTALL_COMMAND = "brew install --cask blackhole-2ch"
export const DEFAULT_APP_BUNDLE_PREFIX = "jp.co.rakuten"

export interface MacApp {
  bundleId: string
  name: string
  pids: number[]
  outputting: boolean
}

export interface AudioDevice {
  uid: string
  name: string
  inputs: number
  outputs: number
  sampleRate: number
}

export type RunHelper = (args: string[]) => Promise<string>

export function helperPath(appRoot: string): string {
  return process.env.MAC_TAP_PATH ?? join(appRoot, "data", "mac-tap", "mac-tap")
}

export function helperInstalled(appRoot: string): boolean {
  return existsSync(helperPath(appRoot))
}

export function runHelper(appRoot: string): RunHelper {
  return (args) =>
    new Promise((resolve, reject) =>
      execFile(helperPath(appRoot), args, { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout))),
    )
}

/** Groups helper processes (Electron apps play from several) under one bundle id, ones making sound first. */
export function groupMacApps(raw: { pid: number; bundleId: string; name: string; outputting: boolean }[]): MacApp[] {
  const byBundle = new Map<string, MacApp>()
  for (const process of raw) {
    if (!process.bundleId) continue
    const app = byBundle.get(process.bundleId) ?? { bundleId: process.bundleId, name: process.name, pids: [], outputting: false }
    app.pids.push(process.pid)
    app.outputting ||= process.outputting
    byBundle.set(process.bundleId, app)
  }
  return [...byBundle.values()].sort((a, b) => Number(b.outputting) - Number(a.outputting) || a.name.localeCompare(b.name))
}

export async function listMacApps(run: RunHelper): Promise<MacApp[]> {
  return groupMacApps(JSON.parse(await run(["list-apps"])))
}

export async function listAudioDevices(run: RunHelper): Promise<AudioDevice[]> {
  return JSON.parse(await run(["list-devices"]))
}

export const isBlackHole = (device: AudioDevice): boolean => /blackhole/i.test(device.name) && device.outputs > 0

export interface AudioDevicesResponse {
  inputs: AudioDevice[]
  outputs: AudioDevice[]
  virtualMic: { installed: boolean; uid?: string; name?: string; installCommand: string; message?: string }
}

export function audioDevicesResponse(devices: AudioDevice[]): AudioDevicesResponse {
  const blackHole = devices.find(isBlackHole)
  return {
    inputs: devices.filter((device) => device.inputs > 0 && !isBlackHole(device)),
    outputs: devices.filter((device) => device.outputs > 0),
    virtualMic: blackHole
      ? { installed: true, uid: blackHole.uid, name: blackHole.name, installCommand: BLACKHOLE_INSTALL_COMMAND }
      : { installed: false, installCommand: BLACKHOLE_INSTALL_COMMAND, message: "需要安装 BlackHole" },
  }
}
