import { describe, expect, it } from "vitest"
import { macAppStatus, PERMISSION_HINT } from "./mac-app-status"

const base = { app: "jp.co.rakuten.link", name: "楽天 Link", phase: "ready" as const, error: undefined, awaitingPermission: false }

describe("macAppStatus", () => {
  it("says when the app is ready", () => {
    expect(macAppStatus(base)).toEqual({ tone: "ok", text: "楽天 Link · 就绪" })
  })

  it("asks for the system permission while the capture waits for it", () => {
    expect(macAppStatus({ ...base, phase: "warming", awaitingPermission: true })).toMatchObject({ tone: "busy", hint: PERMISSION_HINT })
    expect(macAppStatus({ ...base, phase: "warming" }).hint).toBeUndefined()
  })

  it("shows the tap error and points at the permission when that is the cause", () => {
    const failed = macAppStatus({ ...base, phase: "off", error: "没有权限：系统音频录制未授权" })
    expect(failed).toMatchObject({ tone: "bad", text: "楽天 Link · 没有权限：系统音频录制未授权", hint: PERMISSION_HINT })
    expect(macAppStatus({ ...base, phase: "off", error: "找不到目标 app" }).hint).toBeUndefined()
  })

  it("has nothing to show before an app is found", () => {
    expect(macAppStatus({ ...base, app: undefined, name: undefined }).tone).toBe("idle")
  })
})
