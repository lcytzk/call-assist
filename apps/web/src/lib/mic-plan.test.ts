import { describe, expect, it } from "vitest"
import { micModeMessage, micPlan } from "./mic-plan"

const base = { micToCall: false, linkStreaming: true, recording: false, recognition: false, running: false }

describe("micPlan", () => {
  it("opens the microphone for the call while the link is up, even with recognition off and nothing recording", () => {
    expect(micPlan({ ...base, micToCall: true })).toBe("start")
  })

  it("waits for the link", () => {
    expect(micPlan({ ...base, micToCall: true, linkStreaming: false })).toBe("keep")
  })

  it("closes it when the call no longer needs it and no recording recognises it", () => {
    expect(micPlan({ ...base, running: true })).toBe("stop")
    expect(micPlan({ ...base, running: true, recording: true, recognition: true })).toBe("keep")
    expect(micPlan({ ...base, running: true, recording: true, recognition: false })).toBe("stop")
  })

  it("does nothing when everything is off, as before", () => {
    expect(micPlan(base)).toBe("keep")
    expect(micPlan({ ...base, recording: true, recognition: true })).toBe("keep")
  })
})

describe("micModeMessage", () => {
  it("sends nothing while the feature was never on", () => {
    expect(micModeMessage({ on: false, muted: false, sentOn: false, linkStreaming: true })).toBeUndefined()
  })

  it("sends the mode and a mute change once the link is up", () => {
    expect(micModeMessage({ on: true, muted: false, sentOn: false, linkStreaming: true })).toEqual({ on: true, muted: false })
    expect(micModeMessage({ on: true, muted: true, sentOn: true, linkStreaming: true })).toEqual({ on: true, muted: true })
    expect(micModeMessage({ on: true, muted: false, sentOn: false, linkStreaming: false })).toBeUndefined()
  })

  it("says it is off after it was on", () => {
    expect(micModeMessage({ on: false, muted: false, sentOn: true, linkStreaming: true })).toEqual({ on: false, muted: false })
  })
})
