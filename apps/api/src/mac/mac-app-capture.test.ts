import { describe, expect, it, vi } from "vitest"
import { FRAME_SAMPLES } from "../capture.ts"
import { MacAppCapture } from "./mac-app-capture.ts"
import { fakeSpawn } from "./fake-child.ts"

function events() {
  return { onPcm: vi.fn(), onLog: vi.fn(), onError: vi.fn(), onStreaming: vi.fn() }
}

describe("MacAppCapture", () => {
  it("asks the helper for the app and hands 20 ms frames to the pipeline whatever the chunking", async () => {
    const { spawned, spawnFn } = fakeSpawn()
    const capture = new MacAppCapture({ helper: "/h/mac-tap", app: "jp.co.rakuten.link", spawnFn })
    const sink = events()
    await capture.start(sink)
    expect(spawned[0].command).toBe("/h/mac-tap")
    expect(spawned[0].args).toEqual(["tap", "--bundle", "jp.co.rakuten.link"])

    spawned[0].child.stderr.write("streaming\n")
    await new Promise((resolve) => setImmediate(resolve))
    expect(sink.onStreaming).toHaveBeenCalledOnce()

    const bytes = Buffer.alloc(FRAME_SAMPLES * 2 * 2)
    for (let i = 0; i < FRAME_SAMPLES * 2; i++) bytes.writeInt16LE(i % 1000, i * 2)
    spawned[0].child.stdout.write(bytes.subarray(0, 1001))
    spawned[0].child.stdout.write(bytes.subarray(1001))
    await new Promise((resolve) => setImmediate(resolve))
    expect(sink.onPcm).toHaveBeenCalledTimes(2)
    expect(sink.onPcm.mock.calls[0][0]).toHaveLength(FRAME_SAMPLES)
    expect(sink.onPcm.mock.calls[1][0][5]).toBe((FRAME_SAMPLES + 5) % 1000)
  })

  it("reports the helper's own reason when it exits by itself, and stays quiet when stopped", async () => {
    const { spawned, spawnFn } = fakeSpawn()
    const sink = events()
    await new MacAppCapture({ helper: "h", app: "a", spawnFn }).start(sink)
    spawned[0].child.stderr.write("error: 没有找到正在使用音频的目标 app\n")
    spawned[0].child.emit("close", 1)
    expect(sink.onError.mock.calls[0][0]).toBe("没有找到正在使用音频的目标 app")

    const second = fakeSpawn()
    const quiet = events()
    const capture = new MacAppCapture({ helper: "h", app: "a", spawnFn: second.spawnFn })
    await capture.start(quiet)
    await capture.stop()
    expect(second.spawned[0].child.signals).toEqual(["SIGTERM"])
    await new Promise((resolve) => setImmediate(resolve))
    expect(quiet.onError).not.toHaveBeenCalled()
  })
})
