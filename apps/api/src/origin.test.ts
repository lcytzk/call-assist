import { describe, expect, it } from "vitest"
import { isAllowedOrigin } from "./origin.ts"

describe("isAllowedOrigin", () => {
  it("accepts scripts without an Origin and same-host pages", () => {
    expect(isAllowedOrigin(undefined, "x")).toBe(true)
    expect(isAllowedOrigin("http://call-assist.localhost:8000", "call-assist.localhost:8000")).toBe(true)
    expect(isAllowedOrigin("http://127.0.0.1:5173", "127.0.0.1:9000")).toBe(true)
  })

  it("rejects other sites", () => {
    expect(isAllowedOrigin("https://evil.example", "127.0.0.1:9000")).toBe(false)
    expect(isAllowedOrigin("not a url", "127.0.0.1:9000")).toBe(false)
  })

  it("accepts a page on the address the proxy forwarded", () => {
    expect(isAllowedOrigin("http://192.168.1.20:4400", "127.0.0.1:9000", "192.168.1.20:4400")).toBe(true)
    expect(isAllowedOrigin("http://192.168.1.20:4400", "127.0.0.1:9000", ["192.168.1.20:4400", "other"])).toBe(true)
    expect(isAllowedOrigin("http://192.168.1.20:4400", "127.0.0.1:9000", "192.168.1.20:4400, proxy.example")).toBe(true)
  })

  it("rejects a foreign page even when a host was forwarded", () => {
    expect(isAllowedOrigin("http://evil.example", "127.0.0.1:9000", "192.168.1.20:4400")).toBe(false)
    expect(isAllowedOrigin("http://192.168.1.21:4400", "127.0.0.1:9000", "192.168.1.20:4400")).toBe(false)
    expect(isAllowedOrigin("http://evil.example", "127.0.0.1:9000", "")).toBe(false)
  })
})
