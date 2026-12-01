import { describe, expect, it } from "vitest"
import type { CaptureEvents } from "./capture.ts"
import type { DeviceStates } from "./device-watcher.ts"
import { type CleanableCapture, ResilientCapture } from "./resilient-capture.ts"

class FakeDevices implements DeviceStates {
  state: string | undefined = "device"
  private listeners = new Set<() => void>()
  stateOf = () => this.state
  onChange(listener: () => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  set(state: string | undefined) {
    this.state = state
    for (const listener of [...this.listeners]) listener()
  }
}

type Script = (events: CaptureEvents, capture: FakeCapture) => Promise<void>

class FakeCapture implements CleanableCapture {
  stopped = false
  leftovers = false
  cleaned = false
  private release?: () => void
  constructor(private readonly script: Script) {}
  get hasLeftovers() {
    return this.leftovers && !this.cleaned
  }
  async start(events: CaptureEvents) {
    await this.script(events, this)
  }
  holdUntilStopped() {
    return new Promise<void>((resolve) => (this.release = resolve))
  }
  async stop() {
    this.stopped = true
    this.release?.()
  }
  stopNow() {
    this.stopped = true
    this.release?.()
  }
  async cleanupLeftovers() {
    this.cleaned = true
  }
  cleanupLeftoversNow() {
    this.cleaned = true
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(predicate: () => boolean, ms = 3000) {
  const deadline = Date.now() + ms
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("timed out")
    await wait(10)
  }
}

function harness(scripts: Script[], devices = new FakeDevices(), maxBlindFailures?: number) {
  const captures: FakeCapture[] = []
  const log = { streaming: 0, reconnecting: [] as string[], errors: [] as string[] }
  const events: CaptureEvents = {
    onPcm: () => {},
    onLog: () => {},
    onStreaming: () => log.streaming++,
    onReconnecting: (reason) => log.reconnecting.push(reason),
    onError: (message) => log.errors.push(message),
  }
  const resilient = new ResilientCapture({
    devices,
    serial: "S",
    retryMs: 10,
    maxBlindFailures,
    createCapture: () => {
      const capture = new FakeCapture(scripts[Math.min(captures.length, scripts.length - 1)])
      captures.push(capture)
      return capture
    },
  })
  return { resilient, captures, log, events, devices }
}

const streamForever: Script = async (events, capture) => {
  events.onStreaming()
  await capture.holdUntilStopped()
}

describe("ResilientCapture", () => {
  it("stays quiet and keeps one capture while the stream is silent", async () => {
    const { resilient, captures, log, events } = harness([streamForever])
    const done = resilient.start(events)
    await until(() => log.streaming === 1)
    await wait(150)
    expect(captures).toHaveLength(1)
    expect(log.reconnecting).toEqual([])
    await resilient.stop()
    await done
  })

  it("restarts the same source when the phone drops and comes back", async () => {
    const { resilient, captures, log, events, devices } = harness([streamForever])
    const done = resilient.start(events)
    await until(() => log.streaming === 1)

    devices.set(undefined)
    await until(() => log.reconnecting.length === 1)
    expect(log.reconnecting[0]).toBe("手机断开")
    expect(captures[0].stopped).toBe(true)
    expect(captures).toHaveLength(1)

    devices.set("device")
    await until(() => log.streaming === 2)
    expect(captures).toHaveLength(2)
    expect(log.errors).toEqual([])

    await resilient.stop()
    await done
  })

  it("treats an offline phone like a missing one and waits for it", async () => {
    const { resilient, log, events, devices } = harness([streamForever])
    const done = resilient.start(events)
    await until(() => log.streaming === 1)
    devices.set("offline")
    await until(() => log.reconnecting.length === 1)
    await wait(60)
    expect(log.streaming).toBe(1)
    devices.set("device")
    await until(() => log.streaming === 2)
    await resilient.stop()
    await done
  })

  it("retries when the server socket ends by itself", async () => {
    const dropOnce: Script = async (events, capture) => {
      events.onStreaming()
      events.onError("scrcpy-server 中途结束，音频流断开", [])
    }
    const { resilient, log, events } = harness([dropOnce, streamForever])
    const done = resilient.start(events)
    await until(() => log.streaming === 2)
    expect(log.reconnecting).toEqual(["scrcpy-server 中途结束，音频流断开"])
    await resilient.stop()
    await done
  })

  it("cleans up what a failed stop left on the phone once it is back", async () => {
    const { resilient, captures, log, events, devices } = harness([
      async (events, capture) => {
        capture.leftovers = true
        events.onStreaming()
        await capture.holdUntilStopped()
      },
      streamForever,
    ])
    const done = resilient.start(events)
    await until(() => log.streaming === 1)
    devices.set(undefined)
    await until(() => log.reconnecting.length === 1)
    devices.set("device")
    await until(() => log.streaming === 2)
    expect(captures[0].cleaned).toBe(true)
    await resilient.stop()
    await done
  })

  it("does not retry when the phone refuses the source on the first try", async () => {
    const refuse: Script = async (events) => events.onError("手机端没能开始采集", ["denied"], "rejected")
    const { resilient, captures, log, events } = harness([refuse])
    await resilient.start(events)
    expect(log.errors).toEqual(["手机端没能开始采集"])
    expect(captures).toHaveLength(1)
  })

  it("gives up with the error after several failed starts with the phone present", async () => {
    const fail: Script = async (events) => events.onError("连接 scrcpy-server 超时", [])
    const { resilient, captures, log, events } = harness([fail], new FakeDevices(), 3)
    await resilient.start(events)
    expect(captures).toHaveLength(3)
    expect(log.errors).toEqual(["连接 scrcpy-server 超时"])
  })

  it("keeps retrying forever after it has streamed once", async () => {
    const dropAfterStreaming: Script = async (events) => {
      events.onStreaming()
      events.onError("音频流断开", [])
    }
    const { resilient, captures, log, events } = harness([dropAfterStreaming], new FakeDevices(), 2)
    const done = resilient.start(events)
    await until(() => captures.length >= 6)
    expect(log.errors).toEqual([])
    await resilient.stop()
    await done
  })

  it("waits for a phone that is absent at the start", async () => {
    const devices = new FakeDevices()
    devices.state = undefined
    const { resilient, log, events } = harness([streamForever], devices)
    const done = resilient.start(events)
    await until(() => log.reconnecting.length === 1)
    devices.set("device")
    await until(() => log.streaming === 1)
    await resilient.stop()
    await done
  })
})
