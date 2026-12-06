import { describe, expect, it } from "vitest"
import { injectionView } from "./injection-view"

describe("injectionView", () => {
  it("names the four states the top bar shows", () => {
    expect(injectionView(undefined)).toEqual({ kind: "idle" })
    expect(injectionView({ state: "off" })).toEqual({ kind: "idle" })
    expect(injectionView({ state: "ready" })).toEqual({ kind: "connecting" })
    expect(injectionView({ state: "registered" })).toEqual({ kind: "connected" })
    expect(injectionView({ state: "sending" })).toEqual({ kind: "connected" })
    expect(injectionView({ state: "error", message: "没有已连接的手机" })).toEqual({ kind: "error", message: "没有已连接的手机" })
  })
})
