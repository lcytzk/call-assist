import { describe, expect, it } from "vitest"
import { activeCallRecording } from "./call-recording.ts"

const rakuten = "jp.co.rakuten.mobile.rcs"
const line = (time: string, event: string, riid: number, source: string, pack: string) =>
  `12-05 ${time} rec ${event} riid:${riid} uid:10356 session:21905 src:${source} not silenced pack:${pack}`

describe("activeCallRecording", () => {
  it("finds a call recording that started and has not stopped", () => {
    const dump = ["### Recording Activity", line("21:55:43:958", "start", 24935, "VOICE_COMMUNICATION", rakuten), line("21:55:44:948", "update", 24935, "VOICE_COMMUNICATION", rakuten)].join("\n")
    expect(activeCallRecording(dump)).toBe(rakuten)
  })

  it("is over once the same recording stops", () => {
    const dump = [line("21:55:43:958", "start", 24935, "VOICE_COMMUNICATION", rakuten), line("21:55:57:465", "stop", 24935, "VOICE_COMMUNICATION", rakuten)].join("\n")
    expect(activeCallRecording(dump)).toBeUndefined()
  })

  it("counts the phone's own call source too", () => {
    expect(activeCallRecording(line("10:00:00:000", "start", 1, "VOICE_CALL", "com.android.server.telecom"))).toBe("com.android.server.telecom")
  })

  it("ignores recordings that are not calls, whatever their state", () => {
    const dump = [
      line("21:04:11:048", "update", 24815, "HOTWORD", "com.oplus.ovoicemanager.wakeup"),
      line("21:51:12:648", "update", 24823, "REMOTE_SUBMIX", "com.android.shell"),
      line("21:52:28:951", "start", 24847, "MIC", "com.coloros.soundrecorder"),
    ].join("\n")
    expect(activeCallRecording(dump)).toBeUndefined()
  })

  it("keeps a call open while another recording's stop is logged after it", () => {
    const dump = [line("21:55:43:958", "start", 5, "VOICE_COMMUNICATION", rakuten), line("21:55:50:000", "stop", 6, "MIC", "com.x")].join("\n")
    expect(activeCallRecording(dump)).toBe(rakuten)
  })

  it("has nothing in an empty or unrelated dump", () => {
    expect(activeCallRecording("")).toBeUndefined()
    expect(activeCallRecording("player piid:24951 event:stopped")).toBeUndefined()
  })
})
