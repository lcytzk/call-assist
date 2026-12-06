import { describe, expect, it } from "vitest"
import { GpuGate } from "./gpu-gate.ts"

function enabledGate() {
  const gate = new GpuGate()
  gate.enabled = true
  return gate
}

describe("GpuGate", () => {
  it("starts everything at once while off", () => {
    const gate = new GpuGate()
    const started: string[] = []
    gate.acquire("asr", () => started.push("a"))
    gate.acquire("mt", () => started.push("b"))
    expect(started).toEqual(["a", "b"])
  })

  it("runs one at a time while on", () => {
    const gate = enabledGate()
    const started: string[] = []
    const releases: Array<() => void> = []
    for (const name of ["a", "b"]) gate.acquire("asr", (release) => (started.push(name), releases.push(release)))
    expect(started).toEqual(["a"])
    releases[0]()
    expect(started).toEqual(["a", "b"])
  })

  it("hands the lock to a waiting translation before a waiting recognition", () => {
    const gate = enabledGate()
    const started: string[] = []
    let first = () => {}
    gate.acquire("asr", (release) => (first = release))
    gate.acquire("asr", () => started.push("asr"))
    gate.acquire("mt", () => started.push("mt"))
    first()
    expect(started).toEqual(["mt"])
  })

  it("lets a second release of the same hold do nothing", () => {
    const gate = enabledGate()
    const started: string[] = []
    let first = () => {}
    gate.acquire("mt", (release) => (first = release))
    gate.acquire("asr", () => started.push("b"))
    gate.acquire("asr", () => started.push("c"))
    first()
    first()
    expect(started).toEqual(["b"])
  })

  it("starts the waiting ones when switched off", () => {
    const gate = enabledGate()
    const started: string[] = []
    gate.acquire("mt", () => {})
    gate.acquire("asr", () => started.push("a"))
    gate.enabled = false
    expect(started).toEqual(["a"])
  })
})
