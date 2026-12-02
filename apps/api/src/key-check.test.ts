import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { WebSocketServer } from "ws"
import { describe, expect, it } from "vitest"
import { type KeyCheckDeps, type RealtimeProbe, checkKey, probeRealtime } from "./key-check.ts"
import { DASHSCOPE_REGIONS } from "./stt/dashscope.ts"

const reply = (status: number, body: unknown) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })

function deps(overrides: Partial<KeyCheckDeps> = {}): KeyCheckDeps {
  return {
    fetch: reply(200, {}) as unknown as typeof fetch,
    probeRealtime: async () => ({ kind: "ready" }),
    timeoutMs: 1000,
    ...overrides,
  }
}

const withFetch = (handler: () => Promise<Response>) => deps({ fetch: handler as unknown as typeof fetch })

describe("DashScope", () => {
  const byRegion = (answers: Record<"intl" | "cn", RealtimeProbe>) =>
    deps({ probeRealtime: async (url) => (url.startsWith(DASHSCOPE_REGIONS.intl.url) ? answers.intl : answers.cn) })
  const invalid: RealtimeProbe = { kind: "rejected", status: 401, body: '{"code":"InvalidApiKey","message":"Invalid API-key provided."}' }

  it("finds a mainland key on the second try", async () => {
    expect(await checkKey("DASHSCOPE_API_KEY", "k", byRegion({ intl: invalid, cn: { kind: "ready" } }))).toMatchObject({ ok: true, detail: "可用 · 中国大陆（北京）", region: "cn" })
  })

  it("stops at the international site when it accepts the key", async () => {
    const urls: string[] = []
    const result = await checkKey("DASHSCOPE_API_KEY", "k", deps({ probeRealtime: async (url) => (urls.push(url), { kind: "ready" }) }))
    expect(result).toMatchObject({ ok: true, detail: "可用 · 国际（新加坡）", region: "intl" })
    expect(urls).toHaveLength(2)
    expect(urls.map((url) => new URL(url).searchParams.get("model"))).toEqual(["qwen3.8-livetranslate-flash-realtime", "qwen3-asr-flash-realtime"])
  })

  it("names the provider's error code when neither region accepts the key", async () => {
    expect(await checkKey("DASHSCOPE_API_KEY", "k", byRegion({ intl: invalid, cn: invalid }))).toEqual({ ok: false, reason: "两个地域都不认这个 key（InvalidApiKey）", configured: true })
  })

  it("reports a network failure with the host, not a wrong key", async () => {
    const result = await checkKey("DASHSCOPE_API_KEY", "k", byRegion({ intl: { kind: "failed", message: "超时" }, cn: invalid }))
    expect(result).toEqual({ ok: false, reason: "连不上 dashscope-intl.aliyuncs.com：超时", configured: true })
  })

  it("does not call a non-401 rejection a wrong region", async () => {
    const result = await checkKey("DASHSCOPE_API_KEY", "k", byRegion({ intl: { kind: "rejected", status: 403, body: '{"code":"AccessDenied"}' }, cn: invalid }))
    expect(result).toMatchObject({ ok: false, reason: "同传 HTTP 403 AccessDenied · 纯识别 HTTP 403 AccessDenied" })
  })
})

describe("DashScope with two models", () => {
  const arrears: RealtimeProbe = { kind: "refused", code: "Arrearage", message: "Access denied, please make sure your account is in good standing." }
  const byModel = (answers: Record<string, RealtimeProbe>) => deps({ probeRealtime: async (url) => answers[new URL(url).searchParams.get("model")!] })

  it("reports each model, so one in arrears does not hide the one that works", async () => {
    const result = await checkKey("DASHSCOPE_API_KEY", "k", byModel({ "qwen3.8-livetranslate-flash-realtime": { kind: "ready" }, "qwen3-asr-flash-realtime": arrears }))
    expect(result).toMatchObject({ ok: true, detail: "同传 可用 · 纯识别 欠费（Arrearage） · 国际（新加坡）", region: "intl" })
    expect((result as { models: Record<string, { ok: boolean }> }).models["qwen"]).toMatchObject({ ok: false, short: "欠费（Arrearage）", reason: expect.stringContaining("Arrearage") })
    expect((result as { models: Record<string, { ok: boolean }> }).models["qwen-livetranslate"]).toMatchObject({ ok: true })
  })

  it("fails the key only when no model works", async () => {
    const result = await checkKey("DASHSCOPE_API_KEY", "k", byModel({ "qwen3.8-livetranslate-flash-realtime": arrears, "qwen3-asr-flash-realtime": arrears }))
    expect(result).toMatchObject({ ok: false, reason: "同传 欠费（Arrearage） · 纯识别 欠费（Arrearage）" })
  })

  it("sends each model its own session.update", async () => {
    const sent: object[] = []
    await checkKey("DASHSCOPE_API_KEY", "k", deps({ probeRealtime: async (_url, _key, _timeout, update) => (sent.push(update), { kind: "ready" as const }) }))
    expect(sent[0]).toMatchObject({ type: "session.update", session: { output_modalities: ["text"], translation: { language: "zh" } } })
    expect(sent[1]).toMatchObject({ type: "session.update", session: { input_audio_transcription: { language: "ja" } } })
  })
  it("includes measured latency in the summary detail", async () => {
    const result = await checkKey("DASHSCOPE_API_KEY", "k", deps({ probeRealtime: async () => ({ kind: "ready", latencyMs: 240 }) }))
    expect(result).toMatchObject({ ok: true, detail: "可用 · 国际（新加坡） · 240 ms", latencyMs: 240, region: "intl" })
  })
})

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

describe("probeRealtime against a local server", () => {
  async function server(onUpgrade: (accept: () => void, socket: import("node:stream").Duplex) => void) {
    const http = createServer()
    const wss = new WebSocketServer({ noServer: true })
    const sent: string[] = []
    http.on("upgrade", (request, socket, head) =>
      onUpgrade(() => wss.handleUpgrade(request, socket, head, (ws) => {
        ws.on("message", (data) => sent.push(data.toString()))
        ws.send(JSON.stringify({ type: "session.created" }))
      }), socket),
    )
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve))
    const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/`
    return { url, sent, close: () => void http.close() }
  }

  it("plays a short silent session before calling the key usable", async () => {
    const local = await server((accept) => accept())
    expect(await probeRealtime(local.url, "k", 2000, { type: "session.update", session: { input_audio_format: "pcm" } }, 100)).toEqual({
      kind: "ready",
      latencyMs: expect.any(Number),
    })
    expect(local.sent.map((message) => JSON.parse(message).type)).toEqual(["session.update", "input_audio_buffer.append"])
    expect(JSON.parse(local.sent[0]).session).toEqual({ input_audio_format: "pcm" })
    expect(Buffer.from(JSON.parse(local.sent[1]).audio, "base64")).toHaveLength(3200)
    local.close()
  })

  it("reports the HTTP status and body of a refused handshake", async () => {
    const local = await server((_accept, socket) => {
      const body = '{"code":"InvalidApiKey"}'
      socket.write(`HTTP/1.1 401 Unauthorized\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`)
      socket.destroy()
    })
    expect(await probeRealtime(local.url, "k", 2000, {})).toEqual({ kind: "rejected", status: 401, body: '{"code":"InvalidApiKey"}' })
    local.close()
  })

  it("gives up after the timeout when the server never answers", async () => {
    const local = await server(() => {})
    expect(await probeRealtime(local.url, "k", 150, {})).toMatchObject({ kind: "failed" })
    local.close()
  })
})
