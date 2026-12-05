import { describe, expect, it } from "vitest"
import { MacPlaybackClock, PLAYBACK_TAIL_MS } from "./mac-playback.ts"

describe("Mac playback clock", () => {
  it("is audible while playing and for a short tail after, not before or long after", () => {
    let now = 1000
    const clock = new MacPlaybackClock(() => now)
    expect(clock.audible).toBe(false)
    clock.begin()
    now += 5000
    expect(clock.audible).toBe(true)
    clock.end()
    now += PLAYBACK_TAIL_MS - 1
    expect(clock.audible).toBe(true)
    now += 2
    expect(clock.audible).toBe(false)
  })

  it("stays audible until every overlapping sentence has ended", () => {
    const clock = new MacPlaybackClock(() => 0)
    clock.begin()
    clock.begin()
    clock.end()
    expect(clock.audible).toBe(true)
  })
})
