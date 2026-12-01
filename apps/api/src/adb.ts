import { execFile, spawnSync } from "node:child_process"
import type { AdbDevice } from "./types.ts"

export function parseAdbDevices(output: string): AdbDevice[] {
  const devices: AdbDevice[] = []
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("*") || line.startsWith("List of devices")) continue
    const [serial, state, ...rest] = line.split(/\s+/)
    if (!serial || !state) continue
    const device: AdbDevice = { serial, state }
    const model = rest.find((token) => token.startsWith("model:"))
    if (model) device.model = model.slice("model:".length).replaceAll("_", " ")
    devices.push(device)
  }
  return devices
}

export interface PhoneProps {
  model?: string
  androidVersion?: string
  sdk?: number
}

export function parsePhoneProps(output: string): PhoneProps {
  const [model, androidVersion, sdk] = output.split(/\r?\n/).map((line) => line.trim())
  const props: PhoneProps = {}
  if (model) props.model = model
  if (androidVersion) props.androidVersion = androidVersion
  const sdkNumber = Number(sdk)
  if (Number.isInteger(sdkNumber) && sdkNumber > 0) props.sdk = sdkNumber
  return props
}

export const PHONE_PROPS_SCRIPT =
  "getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk"

export interface RunResult {
  stdout: string
  stderr: string
}

export class AdbError extends Error {
  constructor(message: string, readonly stderr = "") {
    super(message)
  }
}

export class Adb {
  constructor(readonly path: string) {}

  run(args: string[], timeoutMs = 10_000): Promise<RunResult> {
    return new Promise((resolve, reject) => {
      execFile(this.path, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) {
          const detail = (stderr || stdout || error.message).trim()
          reject(new AdbError(`adb ${args.join(" ")}: ${detail}`, stderr))
          return
        }
        resolve({ stdout, stderr })
      })
    })
  }

  /** For exit handlers, where async work will not finish. */
  runSync(args: string[], timeoutMs = 3000): void {
    spawnSync(this.path, args, { timeout: timeoutMs, stdio: "ignore" })
  }

  async listDevices(): Promise<AdbDevice[]> {
    const { stdout } = await this.run(["devices", "-l"])
    const devices = parseAdbDevices(stdout)
    return Promise.all(
      devices.map(async (device) => {
        if (device.state !== "device") return device
        try {
          const { stdout: props } = await this.run(["-s", device.serial, "shell", PHONE_PROPS_SCRIPT], 5000)
          return { ...device, ...parsePhoneProps(props) }
        } catch {
          return device
        }
      }),
    )
  }
}
