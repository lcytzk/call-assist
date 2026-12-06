import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { CaptureLink, type MicToCall } from "./sessions.ts"
import { SessionStore } from "./session-store.ts"

let root: string
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "call-assist-mic-"))))
afterEach(() => rmSync(root, { recursive: true, force: true }))

function makeLink() {
  const calls: string[] = []
  const micToCall: MicToCall = {
    setMode: (on, muted, serial) => void calls.push(`mode:${on}:${muted}:${serial}`),
    push: (pcm) => void calls.push(`push:${pcm.length}`),
  }
  const sink = { sendJson: () => {}, sendPcm: () => {}, bufferedBytes: () => 0, close: () => {} }
  const link = new CaptureLink("test-tone", "PHONE1", sink, { store: new SessionStore(root), devices: { stateOf: () => "device", onChange: () => () => {} }, secrets: { get: () => undefined }, micToCall }, { autoGain: true, record: false })
  return { link, calls }
}

describe("the microphone into the phone call", () => {
  it("is routed to the call without a recording or any recognition", () => {
    const { link, calls } = makeLink()
    expect(link.recording).toBe(false)
    link.setMicToCall(true, false)
    link.pushMicPcm(Buffer.alloc(640))
    expect(calls).toEqual(["mode:true:false:PHONE1", "push:640"])
  })

  it("is not routed when it was not asked for, so everything is as before", () => {
    const { link, calls } = makeLink()
    link.pushMicPcm(Buffer.alloc(640))
    expect(calls).toEqual([])
  })

  it("passes a mute on live, and lets go when the link closes", async () => {
    const { link, calls } = makeLink()
    link.setMicToCall(true, false)
    link.setMicToCall(true, true)
    await link.close("client-closed")
    link.pushMicPcm(Buffer.alloc(640))
    expect(calls).toEqual(["mode:true:false:PHONE1", "mode:true:true:PHONE1", "mode:false:false:PHONE1"])
  })
})
