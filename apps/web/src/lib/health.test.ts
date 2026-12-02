import { describe, expect, it } from "vitest"
import type { ConversationSnapshot } from "./conversation"
import { modelNeeded, recognitionHealth, replyHealth } from "./health"
import { recognizerById } from "./recognizers"

const snapshot = { entries: [], blocked: undefined } as unknown as ConversationSnapshot
const configured = { DASHSCOPE_API_KEY: true, DEEPSEEK_API_KEY: true }
const qwen = recognizerById("qwen")

describe("recognitionHealth", () => {
  it("is ok without any check result, and unknown until the keys are known", () => {
    expect(recognitionHealth(qwen, configured, {})).toEqual({ kind: "ok" })
    expect(recognitionHealth(qwen, undefined, {})).toEqual({ kind: "unknown" })
  })

  it("reports a key that failed its check, but a missing key wins over an old failed check", () => {
    const checks = { DASHSCOPE_API_KEY: { status: "failed", reason: "两个地域都不认这个 key" } } as const
    expect(recognitionHealth(qwen, configured, checks)).toEqual({ kind: "error", message: "阿里 Qwen key：两个地域都不认这个 key" })
    expect(recognitionHealth(qwen, { ...configured, DASHSCOPE_API_KEY: false }, checks)).toEqual({ kind: "missing", names: ["DASHSCOPE_API_KEY"] })
  })
})

describe("recognitionHealth with a key that serves two models", () => {
  const checks = {
    DASHSCOPE_API_KEY: {
      status: "ok",
      detail: "同传 可用 · 纯识别 欠费（Arrearage）",
      models: { "qwen-livetranslate": { ok: true, detail: "可用" }, qwen: { ok: false, reason: "阿里云账户欠费（Arrearage）", short: "欠费（Arrearage）" } },
    },
  } as const

  it("judges each recogniser by its own model", () => {
    expect(recognitionHealth(recognizerById("qwen-livetranslate"), configured, checks)).toEqual({ kind: "ok" })
    expect(recognitionHealth(qwen, configured, checks)).toEqual({ kind: "error", message: "阿里 Qwen key：阿里云账户欠费（Arrearage）" })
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
})

describe("modelNeeded", () => {
  it("is idle only with suggestions off and the recogniser doing the translation", () => {
    expect(modelNeeded(true, true)).toBe(true)
    expect(modelNeeded(false, false)).toBe(true)
    expect(modelNeeded(false, true)).toBe(false)
  })
})
