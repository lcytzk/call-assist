import { describe, expect, it } from "vitest"
import { TopicTidy } from "./topic-tidy"

const RAW = "明天7点 两个人 想坐包间"
const TIDY = "要办的事\n- 预约明天 7 点，两个人\n- 想坐包间"

function deferred() {
  let resolve!: (value: string) => void
  let reject!: (error: Error) => void
  const promise = new Promise<string>((ok, fail) => ((resolve = ok), (reject = fail)))
  return { promise, resolve, reject }
}

describe("topic tidy", () => {
  it("shows the tidy text for review and hands nothing back until accepted", async () => {
    const tidy = new TopicTidy(async () => TIDY)
    await tidy.run(RAW)
    expect(tidy.getSnapshot().phase).toEqual({ name: "review", original: RAW, draft: TIDY })
    tidy.discard()
    expect(tidy.getSnapshot().phase).toEqual({ name: "idle" })
    expect(tidy.undo()).toBeUndefined()
  })

  it("asks the model once per run and not at all for an empty topic", async () => {
    let calls = 0
    const tidy = new TopicTidy(async () => (calls++, TIDY))
    await tidy.run("   ")
    expect(calls).toBe(0)
    await tidy.run(RAW)
    expect(calls).toBe(1)
  })

  it("accepts the draft the user edited, and undo gives back the topic as it was", async () => {
    const tidy = new TopicTidy(async () => TIDY)
    await tidy.run(RAW)
    tidy.editDraft(`${TIDY}\n- 订金`)
    expect(tidy.accept(RAW)).toBe(`${TIDY}\n- 订金`)
    expect(tidy.getSnapshot()).toEqual({ phase: { name: "idle" }, undoable: true })
    expect(tidy.undo()).toBe(RAW)
    expect(tidy.getSnapshot().undoable).toBe(false)
    expect(tidy.undo()).toBeUndefined()
  })

  it("forgets the undo once the topic is edited", async () => {
    const tidy = new TopicTidy(async () => TIDY)
    await tidy.run(RAW)
    tidy.accept(RAW)
    tidy.topicEdited()
    expect(tidy.getSnapshot().undoable).toBe(false)
    expect(tidy.undo()).toBeUndefined()
  })

  it("does not accept an empty draft or when there is nothing to review", async () => {
    const tidy = new TopicTidy(async () => TIDY)
    expect(tidy.accept(RAW)).toBeUndefined()
    await tidy.run(RAW)
    tidy.editDraft("  ")
    expect(tidy.accept(RAW)).toBeUndefined()
  })

  it("a cancelled request cannot show up later", async () => {
    const pending = deferred()
    const tidy = new TopicTidy(() => pending.promise)
    const running = tidy.run(RAW)
    expect(tidy.getSnapshot().phase).toEqual({ name: "working" })
    tidy.cancel()
    pending.resolve(TIDY)
    await running
    expect(tidy.getSnapshot().phase).toEqual({ name: "idle" })
  })

  it("keeps the failure message and lets the user try again", async () => {
    let fail = true
    const tidy = new TopicTidy(async () => {
      if (fail) throw new Error("DeepSeek 402（余额不足）")
      return TIDY
    })
    await tidy.run(RAW)
    expect(tidy.getSnapshot().phase).toEqual({ name: "failed", message: "DeepSeek 402（余额不足）" })
    fail = false
    await tidy.run(RAW)
    expect(tidy.getSnapshot().phase.name).toBe("review")
  })

  it("ignores a second run while one is working", async () => {
    const pending = deferred()
    let calls = 0
    const tidy = new TopicTidy(() => (calls++, pending.promise))
    const first = tidy.run(RAW)
    await tidy.run(RAW)
    pending.resolve(TIDY)
    await first
    expect(calls).toBe(1)
  })
})
