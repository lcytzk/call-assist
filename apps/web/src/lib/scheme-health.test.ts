import { describe, expect, it } from "vitest"
import type { ConversationSnapshot } from "./conversation"
import { schemeHealth } from "./scheme-health"
import { schemeById } from "./schemes"

const snapshot = { entries: [], blocked: undefined } as unknown as ConversationSnapshot
const configured = { DASHSCOPE_API_KEY: true, DEEPSEEK_API_KEY: true }
const qwen = schemeById("qwen")

describe("schemeHealth with key checks", () => {
  it("is ok without any check result", () => {
    expect(schemeHealth(qwen, "deepseek", configured, snapshot, {})).toEqual({ kind: "ok" })
  })

  it("reports a recognizer key that failed its check", () => {
    const checks = { DASHSCOPE_API_KEY: { status: "failed", reason: "两个地域都不认这个 key" } } as const
    expect(schemeHealth(qwen, "deepseek", configured, snapshot, checks)).toEqual({ kind: "error", message: "阿里 key：两个地域都不认这个 key" })
  })

  it("reports a reply key that failed its check, unless replies use Claude", () => {
    const checks = { DEEPSEEK_API_KEY: { status: "failed", reason: "key 无效" } } as const
    expect(schemeHealth(qwen, "deepseek", configured, snapshot, checks)).toEqual({ kind: "error", message: "DeepSeek key：key 无效" })
    expect(schemeHealth(qwen, "claude-os", configured, snapshot, checks)).toEqual({ kind: "ok" })
  })

  it("a missing key still wins over an old failed check", () => {
    const checks = { DASHSCOPE_API_KEY: { status: "failed", reason: "x" } } as const
    expect(schemeHealth(qwen, "deepseek", { ...configured, DASHSCOPE_API_KEY: false }, snapshot, checks)).toEqual({ kind: "missing", names: ["DASHSCOPE_API_KEY"] })
  })
})
