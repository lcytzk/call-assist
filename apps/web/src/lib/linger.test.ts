import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Linger } from "./linger"

describe("Linger", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("holds at once, and lets go only after the grace period without the value", () => {
    const changes: boolean[] = []
    const linger = new Linger(false, 20_000, (held) => changes.push(held))
    linger.set(true)
    expect(linger.held).toBe(true)
    linger.set(false)
    vi.advanceTimersByTime(19_999)
    expect(linger.held).toBe(true)
    vi.advanceTimersByTime(1)
    expect(linger.held).toBe(false)
    expect(changes).toEqual([true, false])
  })

  it("keeps holding through a quick stop and start", () => {
    const changes: boolean[] = []
    const linger = new Linger(false, 20_000, (held) => changes.push(held))
    linger.set(true)
    linger.set(false)
    vi.advanceTimersByTime(5000)
    linger.set(true)
    vi.advanceTimersByTime(60_000)
    expect(linger.held).toBe(true)
    expect(changes).toEqual([true])
  })

  it("starts released when nothing is on", () => {
    expect(new Linger(false, 20_000, () => {}).held).toBe(false)
  })
})
