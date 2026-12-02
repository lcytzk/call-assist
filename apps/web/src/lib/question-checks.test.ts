import { describe, expect, it } from "vitest"
import { type CheckStorage, loadChecked, saveChecked, ticksFor, toggleChecked } from "./question-checks"

function memory(initial?: string): CheckStorage {
  const values = new Map<string, string>()
  if (initial !== undefined) values.set("call-assist.question-checks", initial)
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) }
}

describe("question checks", () => {
  it("toggles a question on and off", () => {
    const once = toggleChecked(new Set(), "要不要订金")
    expect([...once]).toEqual(["要不要订金"])
    expect(toggleChecked(once, "要不要订金").size).toBe(0)
  })

  it("survives a reload", () => {
    const storage = memory()
    saveChecked(storage, new Set(["a", "b"]))
    expect([...loadChecked(storage)]).toEqual(["a", "b"])
  })

  it("starts empty when nothing or garbage was saved", () => {
    expect(loadChecked(memory()).size).toBe(0)
    expect(loadChecked(memory("{oops")).size).toBe(0)
    expect([...loadChecked(memory('["a", 3, null]'))]).toEqual(["a"])
  })

  it("only ticks the questions still in the topic, so a changed question starts unticked", () => {
    const saved = new Set(["要不要订金", "旧问题"])
    expect([...ticksFor(saved, ["要不要订金", "有没有包间"])]).toEqual(["要不要订金"])
  })
})
