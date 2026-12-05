import { describe, expect, it } from "vitest"
import { type KeyCheckDeps, checkKey } from "./key-check.ts"

const reply = (status: number, body: unknown) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })

function deps(overrides: Partial<KeyCheckDeps> = {}): KeyCheckDeps {
  return {
    fetch: reply(200, {}) as unknown as typeof fetch,
    timeoutMs: 1000,
    ...overrides,
  }
}

const withFetch = (handler: () => Promise<Response>) => deps({ fetch: handler as unknown as typeof fetch })

describe("DeepSeek", () => {
  it("shows the balance with its currency", async () => {
    const result = await checkKey("DEEPSEEK_API_KEY", "k", withFetch(reply(200, { is_available: true, balance_infos: [{ currency: "CNY", total_balance: "12.34" }] })))
    expect(result).toMatchObject({ ok: true, detail: expect.stringMatching(/^可用 · 余额 ¥12\.34 · \d+ ms$/), latencyMs: expect.any(Number) })
  })

  it("lists only the currencies that hold money, whatever order they come in", async () => {
    const infos = [{ currency: "USD", total_balance: "0.00" }, { currency: "CNY", total_balance: "9.90" }]
    expect(await checkKey("DEEPSEEK_API_KEY", "k", withFetch(reply(200, { is_available: true, balance_infos: infos })))).toMatchObject({
      ok: true,
      detail: expect.stringMatching(/^可用 · 余额 ¥9\.90 · \d+ ms$/),
    })
  })

  it("says so when the balance is used up", async () => {
    const result = await checkKey("DEEPSEEK_API_KEY", "k", withFetch(reply(200, { is_available: false, balance_infos: [{ currency: "USD", total_balance: "0.00" }] })))
    expect(result).toMatchObject({ ok: false, reason: "余额不足（$0.00）" })
  })

  it("401 is an invalid key", async () => {
    expect(await checkKey("DEEPSEEK_API_KEY", "k", withFetch(reply(401, { error: { message: "Authentication Fails" } })))).toMatchObject({ ok: false, reason: "key 无效" })
  })
})

describe("ElevenLabs", () => {
  const detail = (status: string, message: string) => ({ detail: { type: "authentication_error", code: "unauthorized", message, status } })

  it("200 is fine", async () => {
    expect(await checkKey("ELEVENLABS_API_KEY", "k", withFetch(reply(200, { xi_api_key: "x" })))).toMatchObject({
      ok: true,
      detail: expect.stringMatching(/^可用 · \d+ ms$/),
      latencyMs: expect.any(Number),
    })
  })

  it("tells an invalid key from one that only lacks the account permission", async () => {
    expect(await checkKey("ELEVENLABS_API_KEY", "k", withFetch(reply(401, detail("invalid_api_key", "Invalid API key"))))).toMatchObject({ ok: false, reason: "key 无效" })
    const limited = await checkKey("ELEVENLABS_API_KEY", "k", withFetch(reply(401, detail("missing_permissions", "The API key you used is missing the permission user_read."))))
    expect(limited).toMatchObject({ ok: true, detail: expect.stringMatching(/^key 有效（无读取账户权限，识别权限以实际使用为准） · \d+ ms$/), latencyMs: expect.any(Number) })
  })

  it("shows the provider's message when the answer is not recognised", async () => {
    const result = await checkKey("ELEVENLABS_API_KEY", "k", withFetch(reply(500, detail("boom", "Something broke"))))
    expect(result).toMatchObject({ ok: false, reason: "ElevenLabs 返回 HTTP 500：Something broke" })
  })
})

describe("Soniox", () => {
  it("200 is fine, 401 is an invalid key", async () => {
    expect(await checkKey("SONIOX_API_KEY", "k", withFetch(reply(200, { models: [] })))).toMatchObject({
      ok: true,
      detail: expect.stringMatching(/^可用 · \d+ ms$/),
      latencyMs: expect.any(Number),
    })
    expect(await checkKey("SONIOX_API_KEY", "k", withFetch(reply(401, { status_code: 401 })))).toMatchObject({ ok: false, reason: "key 无效" })
  })
})

describe("common", () => {
  it("a missing key is unconfigured and nothing is requested", async () => {
    const result = await checkKey("SONIOX_API_KEY", undefined, withFetch(async () => Promise.reject(new Error("must not be called"))))
    expect(result).toEqual({ ok: false, reason: "未配置", configured: false })
  })

  it("a network error names the host and never contains the key", async () => {
    const result = await checkKey("DEEPSEEK_API_KEY", "SECRET-VALUE", withFetch(async () => Promise.reject(new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND api.deepseek.com") }))))
    expect(result).toEqual({ ok: false, reason: "连不上 api.deepseek.com：getaddrinfo ENOTFOUND api.deepseek.com", configured: true })
    expect(JSON.stringify(result)).not.toContain("SECRET-VALUE")
  })

  it("a timeout is reported as such", async () => {
    const timeout = Object.assign(new Error("aborted"), { name: "TimeoutError" })
    expect(await checkKey("SONIOX_API_KEY", "k", withFetch(async () => Promise.reject(timeout)))).toMatchObject({ reason: "连不上 api.soniox.com：超时" })
  })

  it("rejects an unknown name", async () => {
    expect(await checkKey("PATH", "k", deps())).toMatchObject({ ok: false })
  })
})
