import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CallMonitor } from "./call-monitor.ts"

const CALLING = "12-05 21:55:43:958 rec start riid:24935 uid:10356 session:21905 src:VOICE_COMMUNICATION not silenced pack:jp.co.rakuten.mobile.rcs"
const ENDED = `${CALLING}\n12-05 21:55:57:465 rec stop riid:24935 uid:10356 session:21905 src:VOICE_COMMUNICATION not silenced pack:jp.co.rakuten.mobile.rcs`

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup(outputs: (string | Error)[]) {
  const changes: { active: boolean; pack?: string }[] = []
  const errors: string[] = []
  let polls = 0
  const monitor = new CallMonitor({
    probe: async () => {
      const next = outputs[Math.min(polls++, outputs.length - 1)]
      if (next instanceof Error) throw next
      return next
    },
    onChange: (change) => changes.push(change),
    onProbeError: (error) => errors.push(error.message),
  })
  return { monitor, changes, errors }
}

describe("CallMonitor", () => {
  it("reports a call when its recording appears and when it is gone for two polls", async () => {
    const { monitor, changes } = setup(["", CALLING, CALLING, ENDED, ENDED])
    monitor.start()
    await vi.advanceTimersByTimeAsync(1000)
    expect(changes).toEqual([{ active: true, pack: "jp.co.rakuten.mobile.rcs" }])
    await vi.advanceTimersByTimeAsync(1000)
    await vi.advanceTimersByTimeAsync(1000)
    expect(changes).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(changes.at(-1)).toEqual({ active: false })
    expect(monitor.inCall).toBe(false)
    monitor.stop()
  })

  it("keeps the state through a failed poll", async () => {
    const { monitor, changes, errors } = setup([CALLING, new Error("device offline"), CALLING])
    monitor.start()
    await vi.advanceTimersByTimeAsync(2000)
    expect(errors).toEqual(["device offline"])
    expect(changes).toHaveLength(1)
    expect(monitor.inCall).toBe(true)
    monitor.stop()
  })

  it("stops polling and forgets the call when stopped", async () => {
    const { monitor, changes } = setup([CALLING])
    monitor.start()
    await vi.advanceTimersByTimeAsync(0)
    monitor.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(changes).toHaveLength(1)
    expect(monitor.inCall).toBe(false)
  })
})
