import type { DevicesResponse } from "@api/types"

/** Long enough to ride over an adb blip, short enough that a pulled cable does not leave a recording running. */
export const PHONE_LOSS_GRACE_MS = 3000

/** Unknown (not loaded, no phone chosen) is not gone: only a loaded list that lacks the phone counts. */
export function phoneGone(devices: DevicesResponse | undefined, serial: string | undefined): boolean {
  if (!devices || !serial) return false
  return !devices.devices.some((device) => device.serial === serial && device.state === "device")
}

/** Fires once when the phone has been gone for the whole grace period; coming back in time cancels it. */
export class PhoneLossTimer {
  private timer?: ReturnType<typeof setTimeout>

  private readonly onLost: () => void
  private readonly graceMs: number

  constructor(onLost: () => void, graceMs = PHONE_LOSS_GRACE_MS) {
    this.onLost = onLost
    this.graceMs = graceMs
  }

  update(gone: boolean): void {
    if (!gone) return this.cancel()
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      this.onLost()
    }, this.graceMs)
  }

  cancel(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }
}
