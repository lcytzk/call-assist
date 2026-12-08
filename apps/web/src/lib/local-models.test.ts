import { describe, expect, it } from "vitest"
import { LOADING_TEXT, NOT_LOADED_TEXT, loadDetail, localModelStatus, localTtsStatus } from "./local-models"

describe("localModelStatus", () => {
  it("says not loaded until the 内存 button loads the model", () => {
    expect(localModelStatus(false, { tone: "ok", text: "可用" })).toEqual({ tone: "idle", text: NOT_LOADED_TEXT })
    expect(localModelStatus(false, { tone: "bad", text: "出错" })).toEqual({ tone: "idle", text: NOT_LOADED_TEXT })
  })

  it("says loading while starting, and keeps the model's own answer once loaded", () => {
    expect(localModelStatus(true, { tone: "busy", text: "启动中" })).toEqual({ tone: "busy", text: LOADING_TEXT })
    expect(localModelStatus(true, { tone: "ok", text: "可用" })).toEqual({ tone: "ok", text: "可用" })
    expect(localModelStatus(true, { tone: "bad", text: "出错" })).toEqual({ tone: "bad", text: "出错" })
  })
})

describe("localTtsStatus", () => {
  it("maps the engine's states, not loaded until held", () => {
    expect(localTtsStatus(false, { state: "ready" })).toEqual({ tone: "idle", text: NOT_LOADED_TEXT })
    expect(localTtsStatus(true, { state: "starting" })).toEqual({ tone: "busy", text: LOADING_TEXT })
    expect(localTtsStatus(true, { state: "ready" })).toEqual({ tone: "ok", text: "可用" })
    expect(localTtsStatus(true, { state: "stopped" })).toEqual({ tone: "idle", text: NOT_LOADED_TEXT })
    expect(localTtsStatus(true, { state: "not-installed", message: "缺引擎" })).toEqual({ tone: "bad", text: "缺引擎" })
    expect(localTtsStatus(true, { state: "error", message: "崩了" })).toEqual({ tone: "bad", text: "崩了" })
  })
})

describe("loadDetail", () => {
  it("shows the load time and memory peak once known", () => {
    expect(loadDetail(undefined)).toBeUndefined()
    expect(loadDetail({})).toBeUndefined()
    expect(loadDetail({ loadMs: 4848 })).toBe("载入 4.8 秒")
    expect(loadDetail({ loadMs: 4848, peakMemoryGb: 3.45 })).toBe("载入 4.8 秒 · 峰值 3.5 GB")
  })
})
