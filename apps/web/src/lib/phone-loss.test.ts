import type { DevicesResponse } from "@api/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PHONE_LOSS_GRACE_MS, PhoneLossTimer, phoneGone } from "./phone-loss"

const list = (...states: [string, string][]) => ({ devices: states.map(([serial, state]) => ({ serial, state })), scrcpy: { available: true } }) as unknown as DevicesResponse

describe("phoneGone", () => {
  it("is gone when the loaded list lacks the phone, or has it offline or unauthorized", () => {
    expect(phoneGone(list(), "A")).toBe(true)
    expect(phoneGone(list(["A", "offline"]), "A")).toBe(true)
    expect(phoneGone(list(["A", "unauthorized"]), "A")).toBe(true)
    expect(phoneGone(list(["B", "device"]), "A")).toBe(true)
  })

  it("is not gone while it is ready, or when nothing is known yet", () => {
    expect(phoneGone(list(["A", "device"]), "A")).toBe(false)
    expect(phoneGone(undefined, "A")).toBe(false)
    expect(phoneGone(list(), undefined)).toBe(false)
  })
})

describe("PhoneLossTimer", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("stops once after the phone has been gone for the grace period", () => {
    const onLost = vi.fn()
    const timer = new PhoneLossTimer(onLost)
    timer.update(true)
    vi.advanceTimersByTime(PHONE_LOSS_GRACE_MS - 1)
    expect(onLost).not.toHaveBeenCalled()
    timer.update(true)
    vi.advanceTimersByTime(1)
    expect(onLost).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(10_000)
    expect(onLost).toHaveBeenCalledTimes(1)
  })

  it("does not stop when the phone is back within the grace period", () => {
    const onLost = vi.fn()
    const timer = new PhoneLossTimer(onLost)
    timer.update(true)
    vi.advanceTimersByTime(2000)
    timer.update(false)
    vi.advanceTimersByTime(10_000)
    expect(onLost).not.toHaveBeenCalled()
  })

  it("waits a full grace period again for the next loss", () => {
    const onLost = vi.fn()
    const timer = new PhoneLossTimer(onLost)
    timer.update(true)
    vi.advanceTimersByTime(2000)
    timer.update(false)
    timer.update(true)
    vi.advanceTimersByTime(2000)
    expect(onLost).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(onLost).toHaveBeenCalledTimes(1)
  })
})
