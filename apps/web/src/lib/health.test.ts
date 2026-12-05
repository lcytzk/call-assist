import { describe, expect, it } from "vitest"
import type { ConversationSnapshot } from "./conversation"
import { healthStatus, recognitionHealth, replyHealth } from "./health"
import { recognizerById } from "./recognizers"

const snapshot = { entries: [], blocked: undefined } as unknown as ConversationSnapshot
const configured = { SONIOX_API_KEY: true, DEEPSEEK_API_KEY: true }
const soniox = recognizerById("soniox")

describe("recognitionHealth", () => {
  it("is ok without any check result, and unknown until the keys are known", () => {
    expect(recognitionHealth(soniox, configured, {})).toEqual({ kind: "ok" })
    expect(recognitionHealth(soniox, undefined, {})).toEqual({ kind: "unknown" })
  })

  it("reports a key that failed its check, but a missing key wins over an old failed check", () => {
    const checks = { SONIOX_API_KEY: { status: "failed", reason: "key 无效" } } as const
    expect(recognitionHealth(soniox, configured, checks)).toEqual({ kind: "error", message: "Soniox key：key 无效" })
    expect(recognitionHealth(soniox, { ...configured, SONIOX_API_KEY: false }, checks)).toEqual({ kind: "missing", names: ["SONIOX_API_KEY"] })
  })
})

describe("replyHealth", () => {
  it("reports a failed DeepSeek key check, unless the model is Claude", () => {
    const checks = { DEEPSEEK_API_KEY: { status: "failed", reason: "key 无效" } } as const
    expect(replyHealth("deepseek", configured, snapshot, checks)).toEqual({ kind: "error", message: "DeepSeek key：key 无效" })
    expect(replyHealth("claude-os", configured, snapshot, checks)).toEqual({ kind: "ok" })
  })

  it("reports a missing DeepSeek key", () => {
    expect(replyHealth("deepseek", { ...configured, DEEPSEEK_API_KEY: false }, snapshot, {})).toEqual({ kind: "missing", names: ["DEEPSEEK_API_KEY"] })
  })

  it("shows a reply error until a later line is answered, then clears it", () => {
    const entries = (list: unknown[]) => ({ entries: list, blocked: undefined }) as unknown as ConversationSnapshot
    const failed = { replyError: "DeepSeek 超时没有回答（20 秒）" }
    expect(replyHealth("deepseek", configured, entries([{}, failed, {}]), {})).toEqual({ kind: "error", message: failed.replyError })
    expect(replyHealth("deepseek", configured, entries([failed, { reply: {} }]), {})).toEqual({ kind: "ok" })
  })
})

describe("healthStatus", () => {
  it("gives each state a tone and the reason when it is not fine", () => {
    expect(healthStatus({ kind: "ok" })).toEqual({ tone: "ok", text: "可用" })
    expect(healthStatus({ kind: "starting" })).toEqual({ tone: "busy", text: "启动中" })
    expect(healthStatus({ kind: "missing", names: ["A", "B"] })).toEqual({ tone: "bad", text: "未配置 A、B" })
    expect(healthStatus({ kind: "error", message: "坏了" })).toEqual({ tone: "bad", text: "坏了" })
    expect(healthStatus({ kind: "unknown" }).tone).toBe("idle")
  })
})
