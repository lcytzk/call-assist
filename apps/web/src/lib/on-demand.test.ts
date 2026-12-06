import { describe, expect, it } from "vitest"
import { LOADING_TEXT, NOT_LOADED_TEXT, onDemandStatus } from "./on-demand"

describe("onDemandStatus", () => {
  it("changes nothing when the switch is off", () => {
    for (const status of [{ tone: "idle", text: "未启动" }, { tone: "busy", text: "启动中" }, { tone: "ok", text: "可用" }] as const) expect(onDemandStatus(false, status)).toBe(status)
  })

  it("says not loaded, loading and available when the switch is on", () => {
    expect(onDemandStatus(true, { tone: "idle", text: "未启动" })).toEqual({ tone: "idle", text: NOT_LOADED_TEXT })
    expect(onDemandStatus(true, { tone: "busy", text: "启动中" })).toEqual({ tone: "busy", text: LOADING_TEXT })
    expect(onDemandStatus(true, { tone: "ok", text: "可用" })).toEqual({ tone: "ok", text: "可用" })
    expect(onDemandStatus(true, { tone: "bad", text: "出错" })).toEqual({ tone: "bad", text: "出错" })
  })
})
