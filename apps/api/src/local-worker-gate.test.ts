import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { GpuGate } from "./gpu-gate.ts"
import { LocalAsrEngine } from "./local-asr/engine.ts"
import { LocalMtEngine } from "./local-mt/engine.ts"

const scripts = join(import.meta.dirname, "..", "scripts")
const pcm = (marker: number) => Int16Array.from({ length: 100 }, () => marker)
const running = (engine: unknown) => Boolean((engine as { active?: unknown }).active)
async function until(check: () => boolean, ms = 4000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

let engines: Array<LocalAsrEngine | LocalMtEngine> = []
function setup(enabled: boolean) {
  const gate = new GpuGate()
  gate.enabled = enabled
  const asr = new LocalAsrEngine({ command: process.execPath, args: [join(scripts, "fake-asr-worker.cjs")] }, { gate })
  const mt = new LocalMtEngine({ command: process.execPath, args: [join(scripts, "fake-mt-worker.cjs")] }, { gate })
  engines.push(asr, mt)
  asr.hold("call")
  mt.hold("call")
  return { gate, asr, mt }
}
const sentence = (text: string) => ({ owner: "page:a", conversation: "c1", text })
afterEach(() => {
  for (const engine of engines) engine.killNow()
  engines = []
})

describe("local workers sharing the gate", () => {
  it("never run a job at the same time while on, and translate first", async () => {
    const { asr, mt } = setup(true)
    await until(() => asr.status.state === "ready" && mt.status.state === "ready")
    let overlapped = false
    const watcher = setInterval(() => void (overlapped ||= running(asr) && running(mt)), 1)
    const finished: string[] = []
    const jobs = [
      ...[1, 2, 3].map((n) => asr.transcribe(pcm(n), "other").then(() => finished.push(`asr${n}`))),
      ...["一", "二"].map((text) => mt.translate(sentence(text)).then(() => finished.push(`mt${text}`))),
    ]
    await Promise.all(jobs)
    clearInterval(watcher)
    expect(overlapped).toBe(false)
    expect(finished.indexOf("mt二")).toBeLessThan(finished.indexOf("asr3"))
  })

  it("lets both run together while off", async () => {
    const { asr, mt } = setup(false)
    await until(() => asr.status.state === "ready" && mt.status.state === "ready")
    let overlapped = false
    const watcher = setInterval(() => void (overlapped ||= running(asr) && running(mt)), 1)
    await Promise.all([asr.transcribe(pcm(1), "other"), mt.translate(sentence("一"))])
    clearInterval(watcher)
    expect(overlapped).toBe(true)
  })

  it("is released after an error and after a crash", async () => {
    const { asr, mt, gate } = setup(true)
    await until(() => asr.status.state === "ready" && mt.status.state === "ready")
    await expect(mt.translate(sentence("bad"))).rejects.toThrow("boom")
    await expect(asr.transcribe(pcm(666), "other")).rejects.toThrow("代码 3")
    const started: string[] = []
    gate.acquire("asr", (release) => (started.push("free"), release()))
    expect(started).toEqual(["free"])
    await until(() => asr.status.state === "ready")
    await expect(asr.transcribe(pcm(7), "other")).resolves.toContain("7:")
  })

  it("is released when a worker is stopped while it holds the gate", async () => {
    const { asr, mt, gate } = setup(true)
    await until(() => asr.status.state === "ready" && mt.status.state === "ready")
    const pending = mt.translate(sentence("一")).catch((error: Error) => error)
    await until(() => running(mt))
    const waiting = asr.transcribe(pcm(1), "other")
    mt.release("call")
    expect(await pending).toBeInstanceOf(Error)
    await expect(waiting).resolves.toContain("1:")
    const started: string[] = []
    gate.acquire("mt", () => started.push("free"))
    expect(started).toEqual(["free"])
  })
})
