import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { InjectTransport } from "./inject-transport.ts"
import { CallInjector, NotActiveError } from "./injector.ts"
import type { PacketFramer } from "./opus-framing.ts"

const SILENCE = Buffer.from("S")
const framer: PacketFramer = {
  silence: SILENCE,
  encode: (pcm) => Array.from({ length: pcm.length }, (_, i) => Buffer.from(`${pcm.toString("ascii")}${i}`)),
}

class FakeTransport implements InjectTransport {
  sent: Buffer[] = []
  opened = false
  closed = false
  lost?: (reason: string) => void
  constructor(private readonly failWith?: string) {}
  async open(onLost: (reason: string) => void) {
    if (this.failWith) throw new Error(this.failWith)
    this.opened = true
    this.lost = onLost
  }
  send(data: Buffer) {
    this.sent.push(data)
  }
  async close() {
    this.closed = true
  }
  get speech() {
    return this.sent.filter((packet) => packet !== SILENCE).map(String)
  }
}

let transports: FakeTransport[]
let failures: string[]
const injector = (): CallInjector =>
  new CallInjector(() => {
    const transport = new FakeTransport(failures.shift())
    transports.push(transport)
    return transport
  }, framer)

beforeEach(() => {
  vi.useFakeTimers()
  transports = []
  failures = []
})
afterEach(() => vi.useRealTimers())

describe("CallInjector, keep-open", () => {
  it("opens when the call starts and sends silence at 50 packets a second", async () => {
    const call = injector()
    call.setActive(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(call.status.state).toBe("registered")
    expect(transports).toHaveLength(1)
    expect(transports[0].sent.length).toBeGreaterThanOrEqual(49)
    expect(transports[0].speech).toEqual([])
  })

  it("sends sentences in the order they were given, whatever the gaps", async () => {
    const call = injector()
    call.setActive(true)
    await vi.advanceTimersByTimeAsync(100)
    const first = call.play(Buffer.from("ab"))
    const second = call.play(Buffer.from("c"))
    await vi.advanceTimersByTimeAsync(20)
    expect((await first).durationMs).toBe(40)
    expect(call.status.state).toBe("sending")
    await vi.advanceTimersByTimeAsync(5000)
    expect(await second).toMatchObject({ durationMs: 20 })
    expect(transports[0].speech).toEqual(["ab0", "ab1", "c0"])
    await vi.advanceTimersByTimeAsync(10_000)
    const third = call.play(Buffer.from("d"))
    await vi.advanceTimersByTimeAsync(20)
    expect(await third).toMatchObject({ startMs: expect.any(Number) })
    expect(transports[0].speech.at(-1)).toBe("d0")
    expect(transports).toHaveLength(1)
  })

  it("closes the session and refuses speech when the call ends", async () => {
    const call = injector()
    call.setActive(true)
    await vi.advanceTimersByTimeAsync(100)
    const pending = call.play(Buffer.from("abcdefgh"))
    await vi.advanceTimersByTimeAsync(20)
    await pending
    call.setActive(false)
    expect(transports[0].closed).toBe(true)
    expect(call.status.state).toBe("off")
    await expect(call.play(Buffer.from("x"))).rejects.toBeInstanceOf(NotActiveError)
  })

  it("fails queued sentences that never started when the call ends", async () => {
    const call = injector()
    call.setActive(true)
    await vi.advanceTimersByTimeAsync(100)
    call.play(Buffer.from("abcdefgh")).catch(() => {})
    const waiting = call.play(Buffer.from("z"))
    const outcome = expect(waiting).rejects.toBeInstanceOf(NotActiveError)
    call.setActive(false)
    await outcome
  })

  it("reports a failed registration and tries again on later polls, not at once", async () => {
    failures = ["手机上的注入服务退出了"]
    const call = injector()
    call.setActive(true)
    await vi.advanceTimersByTimeAsync(10)
    expect(call.status).toEqual({ state: "error", message: "手机上的注入服务退出了" })
    call.setActive(true)
    expect(transports).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(3100)
    call.setActive(true)
    await vi.advanceTimersByTimeAsync(10)
    expect(transports).toHaveLength(2)
    expect(call.status.state).toBe("registered")
  })

  it("goes to error when the phone drops the session", async () => {
    const call = injector()
    call.setActive(true)
    await vi.advanceTimersByTimeAsync(100)
    transports[0].lost?.("注入连接断开")
    expect(call.status).toEqual({ state: "error", message: "注入连接断开" })
  })
})

describe("CallInjector, per-utterance", () => {
  it("opens for a sentence and closes shortly after it", async () => {
    const call = injector()
    call.setStrategy("per-utterance")
    call.setActive(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(transports).toHaveLength(0)
    expect(call.status.state).toBe("ready")
    const played = call.play(Buffer.from("ab"))
    await vi.advanceTimersByTimeAsync(10)
    expect(await played).toMatchObject({ durationMs: 40 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(transports[0].speech).toEqual(["ab0", "ab1"])
    expect(transports[0].closed).toBe(true)
    expect(call.status.state).toBe("ready")
    const again = call.play(Buffer.from("c"))
    await vi.advanceTimersByTimeAsync(10)
    await again
    expect(transports).toHaveLength(2)
  })

  it("switching strategy closes an open session", async () => {
    const call = injector()
    call.setActive(true)
    await vi.advanceTimersByTimeAsync(100)
    call.setStrategy("per-utterance")
    expect(transports[0].closed).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(transports).toHaveLength(1)
  })
})
