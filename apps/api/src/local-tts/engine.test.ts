import { EventEmitter } from "node:events"
import { Readable } from "node:stream"
import { describe, expect, it, vi } from "vitest"
import { type LocalTtsCommand, LocalTtsEngine } from "./engine.ts"

class FakeChild extends EventEmitter {
  pid = 4242
  stdout = new Readable({ read() {} })
  stderr = new Readable({ read() {} })
  signals: string[] = []
  kill(signal: string) {
    this.signals.push(signal)
    queueMicrotask(() => this.emit("close", null, signal))
    return true
  }
}

const command = (required: string[] = []): LocalTtsCommand => ({
  command: "/fake/run",
  args: (port) => ["--port", String(port)],
  env: { HOME: "/fake/home" },
  required,
})

function setup(options: { versionFails?: number; speakers?: unknown[] } = {}) {
  const children: FakeChild[] = []
  const calls: string[] = []
  let versionFails = options.versionFails ?? 0
  const speakers = options.speakers ?? [{ name: "まお", styles: [{ id: 1 }] }, { name: "猩々博士 (雑談ボイス)", styles: [{ id: 5306848, name: "ノーマル" }] }]
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname + new URL(url).search
    calls.push(`${init?.method ?? "GET"} ${path}`)
    if (path === "/version") return versionFails-- > 0 ? new Response("", { status: 503 }) : Response.json("1.2.0")
    if (path === "/speakers") return Response.json(speakers)
    if (path.startsWith("/audio_query")) return Response.json({ speedScale: 1 })
    if (path.startsWith("/synthesis")) return new Response(Buffer.from(`wav:${init?.body}`))
    return new Response("", { status: 404 })
  }) as typeof fetch
  const spawnFn = vi.fn(() => {
    const child = new FakeChild()
    children.push(child)
    return child
  }) as never
  const engine = new LocalTtsEngine(command(), { spawn: spawnFn, fetch: fakeFetch, freePort: async () => 5555 })
  return { engine, children, calls, spawnFn: spawnFn as unknown as ReturnType<typeof vi.fn> }
}

const until = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 10))
}

describe("LocalTtsEngine", () => {
  it("reports a missing install without spawning", () => {
    const spawnFn = vi.fn()
    const engine = new LocalTtsEngine(command(["/nonexistent/run"]), { spawn: spawnFn as never })
    expect(engine.status.state).toBe("not-installed")
    engine.start()
    expect(spawnFn).not.toHaveBeenCalled()
    expect(engine.status.message).toContain("local-tts/setup.sh")
  })

  it("starts on a free port with its own HOME, finds the voice by name, warms up, then is ready", async () => {
    const { engine, calls, spawnFn } = setup({ versionFails: 2 })
    expect(engine.status.state).toBe("stopped")
    engine.start()
    expect(engine.status.state).toBe("starting")
    await until(() => engine.status.state === "ready")
    expect(engine.status).toMatchObject({ state: "ready", port: 5555, pid: 4242 })
    const [file, args, options] = spawnFn.mock.calls[0]
    expect(file).toBe("/fake/run")
    expect(args).toEqual(["--port", "5555"])
    expect(options.env.HOME).toBe("/fake/home")
    expect(calls.filter((call) => call.startsWith("POST /audio_query"))).toEqual([expect.stringContaining("speaker=5306848")])
  })

  it("synthesizes 48 kHz stereo with the voice's style and keeps the order of requests", async () => {
    const { engine, calls } = setup()
    engine.start()
    const [first, second] = [engine.synthesize("一"), engine.synthesize("二")]
    expect(String(await first)).toContain('"outputSamplingRate":48000')
    expect(String(await first)).toContain('"outputStereo":true')
    await second
    const texts = calls.filter((call) => call.includes("audio_query")).map((call) => decodeURIComponent(call.split("text=")[1]))
    expect(texts).toEqual(["はい。", "一", "二"])
  })

  it("puts the lead-in silence into the query: 0.3 s by default, the given value clamped to 0..1 s", async () => {
    const { engine } = setup()
    engine.start()
    expect(String(await engine.synthesize("一"))).toContain('"prePhonemeLength":0.3')
    expect(String(await engine.synthesize("一", 0.5))).toContain('"prePhonemeLength":0.5')
    expect(String(await engine.synthesize("一", 7))).toContain('"prePhonemeLength":1')
    expect(String(await engine.synthesize("一", -1))).toContain('"prePhonemeLength":0')
  })

  it("is an error when the voice is not installed, and kills the process", async () => {
    const { engine, children } = setup({ speakers: [{ name: "まお", styles: [{ id: 1 }] }] })
    engine.start()
    await until(() => engine.status.state === "error")
    expect(engine.status.message).toContain("猩々博士")
    expect(children[0].signals).toContain("SIGKILL")
    await expect(engine.synthesize("x")).rejects.toThrow("猩々博士")
  })

  it("is an error when the process dies, with its last words", async () => {
    const { engine, children } = setup({ versionFails: 1000 })
    engine.start()
    await until(() => children.length > 0)
    children[0].stderr.push("RuntimeError: out of memory\n")
    await new Promise((resolve) => setTimeout(resolve, 10))
    children[0].emit("close", 1, null)
    await until(() => engine.status.state === "error")
    expect(engine.status.message).toContain("代码 1")
    expect(engine.status.message).toContain("out of memory")
  })

  it("stops its process on stop and can be started again", async () => {
    const { engine, children } = setup()
    engine.start()
    await until(() => engine.status.state === "ready")
    engine.stop()
    expect(engine.status.state).toBe("stopped")
    expect(children[0].signals).toEqual(["SIGTERM"])
    await expect(engine.synthesize("x")).rejects.toThrow()
    engine.start()
    await until(() => engine.status.state === "ready")
    expect(children).toHaveLength(2)
  })

  it("stops quietly when let go before it has even found a port", async () => {
    const { engine, children } = setup()
    engine.start()
    expect(engine.status.state).toBe("starting")
    engine.stop()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(engine.status.state).toBe("stopped")
    expect(children).toHaveLength(0)
  })

  it("kills a starting engine without turning the unload into an error", async () => {
    const { engine, children } = setup({ versionFails: 1000 })
    engine.start()
    await until(() => children.length > 0)
    engine.stop()
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(engine.status.state).toBe("stopped")
    expect(children[0].signals).toEqual(["SIGTERM"])
  })

  it("kills the process at once when the API exits", async () => {
    const { engine, children } = setup()
    engine.start()
    await until(() => engine.status.state === "ready")
    engine.killNow()
    expect(children[0].signals).toEqual(["SIGKILL"])
  })
})
