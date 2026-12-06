import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { LocalMtEngine } from "./engine.ts"
import { historyWindow, type Pair } from "./history.ts"
import { localMtPages } from "./routes.ts"

const worker = join(import.meta.dirname, "..", "..", "scripts", "fake-mt-worker.cjs")
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
async function until(check: () => boolean, ms = 4000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

let engines: LocalMtEngine[] = []
const make = (options = {}, required?: string[]) => {
  const engine = new LocalMtEngine({ command: process.execPath, args: [worker], required }, options)
  engines.push(engine)
  return engine
}
afterEach(() => {
  for (const engine of engines) engine.killNow()
  engines = []
})
const say = (text: string, conversation = "c1", owner = "page:a") => ({ owner, conversation, text })

describe("historyWindow", () => {
  const pairs = (count: number): Pair[] => Array.from({ length: count }, (_, i) => [`s${i}`, `t${i}`])
  const span = (count: number) => {
    const window = historyWindow(pairs(count))
    return [window.length, window[0]?.[0]]
  }

  it("grows to 15, then drops the oldest 8 at once", () => {
    expect([0, 1, 8, 15, 16, 17, 23, 24].map(span)).toEqual([[0, undefined], [1, "s0"], [8, "s0"], [15, "s0"], [8, "s8"], [9, "s8"], [15, "s8"], [8, "s16"]])
  })
})

describe("LocalMtEngine", () => {
  it("runs only while held and leaves no process after release or an abandoned page", async () => {
    const engine = make({ graceMs: 50 })
    expect(engine.status.state).toBe("off")
    engine.hold("page:a")
    await until(() => engine.status.state === "ready")
    let pid = engine.status.pid!
    engine.release("page:a")
    await until(() => !alive(pid))
    engine.hold("page:a")
    await until(() => engine.status.state === "ready")
    pid = engine.status.pid!
    engine.releaseLater("page:a")
    await until(() => !alive(pid))
    expect(engine.status.state).toBe("off")
  })

  it("translates in the order asked, queued while loading, each seeing the ones before", async () => {
    const engine = make()
    engine.hold("page:a")
    const done: string[] = []
    const deltas: string[] = []
    await Promise.all(["一", "二", "三"].map((text) => engine.translate(say(text), (delta) => deltas.push(delta)).then((zh) => done.push(zh))))
    expect(done).toEqual(["译:一|0|", "译:二|1:一|", "译:三|2:一|"])
    expect(deltas).toEqual(["译:", "译:", "译:"])
  })

  it("keeps only the window, starts over with a new conversation, and passes the context", async () => {
    const engine = make()
    engine.hold("page:a")
    let last = ""
    for (let i = 0; i <= 16; i++) last = await engine.translate(say(`s${i}`))
    expect(last).toBe("译:s16|8:s8|")
    expect(await engine.translate({ ...say("新", "c2"), context: "予約" })).toBe("译:新|0|予約")
  })

  it("translates Chinese to Japanese standalone: no history in, none left behind", async () => {
    const engine = make()
    engine.hold("page:a")
    await engine.translate(say("一"))
    expect(await engine.translate({ ...say("我想预约", "speak"), direction: "zh-ja", standalone: true, context: "予約" })).toBe("译:我想预约|0|予約|zh-ja")
    expect(await engine.translate({ ...say("日本語", "speak"), standalone: true })).toBe("译:日本語|0|")
    expect(await engine.translate(say("二"))).toBe("译:二|1:一|")
  })

  it("sends the form, ja-easy, glossary and examples for zh-ja only, examples as the history", async () => {
    const engine = make()
    engine.hold("page:a")
    const zhJa = { ...say("我想预约", "speak"), direction: "zh-ja" as const, standalone: true }
    expect(await engine.translate({ ...zhJa, speakOptions: { form: "plain", glossary: [{ source: "预约", target: "予約" }], examples: [["你好", "こんにちは。"]] } })).toBe("译:我想预约|1:你好||zh-ja:plain:g1")
    expect(await engine.translate({ ...zhJa, speakOptions: { easy: true } })).toBe("译:我想预约|0||zh-ja:easy")
    expect(await engine.translate({ ...say("日本語", "speak"), standalone: true, speakOptions: { form: "plain" } })).toBe("译:日本語|0|")
  })

  it("cleans the options of a page's zh-ja request", async () => {
    const engine = make()
    const sent: { type: string; text?: string }[] = []
    const listeners: Record<string, (data: unknown) => void> = {}
    localMtPages(engine)({ send: (data) => sent.push(JSON.parse(data)), ping: () => {}, terminate: () => {}, on: (event, listener) => void (listeners[event] = listener) }, "abc")
    listeners.message(JSON.stringify({ type: "translate", id: "s-u1", conversation: "1", text: "你好", direction: "zh-ja", standalone: true, form: "polite", easy: true, glossary: [{ source: "a", target: "<|plamo:x" }] }))
    await until(() => sent.some((message) => message.type === "done"))
    expect(sent.find((message) => message.type === "done")?.text).toBe("译:你好|0||zh-ja:easy")
    listeners.close(undefined)
  })

  it("passes the direction and standalone flag from the page's request", async () => {
    const engine = make()
    const sent: { type: string; text?: string }[] = []
    const listeners: Record<string, (data: unknown) => void> = {}
    localMtPages(engine)({ send: (data) => sent.push(JSON.parse(data)), ping: () => {}, terminate: () => {}, on: (event, listener) => void (listeners[event] = listener) }, "abc")
    listeners.message(JSON.stringify({ type: "translate", id: "s-u1", conversation: "1", text: "你好", direction: "zh-ja", standalone: true }))
    await until(() => sent.some((message) => message.type === "done"))
    expect(sent.find((message) => message.type === "done")?.text).toBe("译:你好|0||zh-ja")
    listeners.close(undefined)
  })

  it("drops one page's waiting sentences on reset, and failures do not enter the history", async () => {
    const engine = make()
    engine.hold("page:a")
    const first = engine.translate(say("一"))
    const dropped = engine.translate(say("二"))
    const kept = engine.translate(say("三", "other", "page:b"))
    engine.cancel("page:a")
    await expect(dropped).rejects.toThrow("重新开始")
    await expect(first).rejects.toThrow("重新开始")
    expect(await kept).toBe("译:三|0|")
    await expect(engine.translate(say("bad", "other"))).rejects.toThrow("本地翻译失败：boom")
    expect(await engine.translate(say("四", "other"))).toBe("译:四|1:三|")
  })

  it("refuses when nothing holds it, and says how to set up when the environment is missing", async () => {
    await expect(make().translate(say("一"))).rejects.toThrow("没有启动")
    const engine = make({}, ["/nowhere/python"])
    engine.hold("page:a")
    expect(engine.status.message).toContain("local-mt/setup.sh")
    await expect(engine.translate(say("一"))).rejects.toThrow("没有装好")
  })

  it("serves a page over its socket, streaming each sentence", async () => {
    const engine = make()
    const sent: { type: string; text?: string }[] = []
    const listeners: Record<string, (data: unknown) => void> = {}
    localMtPages(engine)({ send: (data) => sent.push(JSON.parse(data)), ping: () => {}, terminate: () => {}, on: (event, listener) => void (listeners[event] = listener) }, "abc")
    listeners.message(JSON.stringify({ type: "translate", id: "s-u1", conversation: "1", text: "一" }))
    await until(() => sent.some((message) => message.type === "done"))
    expect(sent.filter((message) => message.type !== "status").map((message) => [message.type, message.text])).toEqual([["delta", "译:"], ["done", "译:一|0|"]])
    listeners.message("release")
    expect(engine.status.state).toBe("off")
    listeners.close(undefined)
  })
})
