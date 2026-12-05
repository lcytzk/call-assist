import { spawn } from "node:child_process"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { LocalAsrEngine, type LocalAsrCommand } from "./engine.ts"

const worker = join(import.meta.dirname, "..", "..", "scripts", "fake-asr-worker.cjs")
const command: LocalAsrCommand = { command: process.execPath, args: [worker] }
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
const pcm = (marker: number) => Int16Array.from({ length: 100 }, () => marker)

let engines: LocalAsrEngine[] = []
const make = (options = {}, custom = command) => {
  const engine = new LocalAsrEngine(custom, options)
  engines.push(engine)
  return engine
}
afterEach(() => {
  for (const engine of engines) engine.killNow()
  engines = []
})

describe("LocalAsrEngine", () => {
  it("runs no process until something holds it, and ends it when the last holder releases", async () => {
    const engine = make()
    expect(engine.status.state).toBe("off")
    engine.hold("page:a")
    engine.hold("page:b")
    await until(() => engine.status.state === "ready")
    const pid = engine.status.pid!
    engine.release("page:a")
    expect(alive(pid)).toBe(true)
    engine.release("page:b")
    expect(engine.status.state).toBe("off")
    await until(() => !alive(pid))
  })

  it("gives a page that vanished a moment, and keeps going when it comes back", async () => {
    const engine = make({ graceMs: 80 })
    engine.hold("page:a")
    await until(() => engine.status.state === "ready")
    const pid = engine.status.pid!
    engine.releaseLater("page:a")
    engine.hold("page:a")
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(engine.status.pid).toBe(pid)
    engine.releaseLater("page:a")
    await until(() => !alive(pid))
  })

  it("keeps audio asked for while loading, runs one at a time and puts the other party first", async () => {
    const engine = make()
    engine.hold("call")
    const order: string[] = []
    const ask = (marker: number, priority: "other" | "me") => engine.transcribe(pcm(marker), priority).then((text) => void order.push(text))
    expect(engine.status.state).toBe("starting")
    await Promise.all([ask(1, "me"), ask(2, "me"), ask(3, "other"), ask(4, "other")])
    expect(order).toEqual(["3:100", "4:100", "1:100", "2:100"])
  })

  it("reports a crash with the reason, fails the waiting audio and starts once more", async () => {
    const engine = make()
    engine.hold("call")
    await until(() => engine.status.state === "ready")
    const first = engine.status.pid
    await expect(engine.transcribe(pcm(666), "other")).rejects.toThrow("代码 3")
    await until(() => engine.status.state === "ready")
    expect(engine.status.pid).not.toBe(first)
  })

  it("says how to set up when the environment is missing", () => {
    const engine = make({}, { ...command, required: ["/nowhere/python"] })
    engine.hold("page:a")
    expect(engine.status).toMatchObject({ state: "error" })
    expect(engine.status.message).toContain("setup.sh")
  })

  it("leaves no orphan when its own process is killed outright", async () => {
    const script = `
      import { LocalAsrEngine } from ${JSON.stringify(join(import.meta.dirname, "engine.ts"))}
      const engine = new LocalAsrEngine({ command: process.execPath, args: [${JSON.stringify(worker)}] })
      engine.subscribe((status) => status.state === "ready" && console.log("READY " + status.pid))
      engine.hold("call")
    `
    const parent = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { cwd: join(import.meta.dirname, "..", ".."), stdio: ["ignore", "pipe", "inherit"] })
    const pid = await new Promise<number>((resolve) =>
      parent.stdout!.on("data", (data) => {
        const found = /READY (\d+)/.exec(String(data))
        if (found) resolve(Number(found[1]))
      }),
    )
    expect(alive(pid)).toBe(true)
    parent.kill("SIGKILL")
    await until(() => !alive(pid))
  })
})

describe("recognition language", () => {
  it("tells the worker which language the channel speaks, Japanese unless asked", async () => {
    const engine = make()
    engine.hold("test")
    expect(await engine.transcribe(pcm(7), "me")).toBe("7:100")
    expect(await engine.transcribe(pcm(8), "me", "zh")).toBe("8:100@Chinese")
  })
})
