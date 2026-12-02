import { afterEach, describe, expect, it } from "vitest"
import { type KeyCheckDeps, checkKey, probeRealtime } from "./key-check.ts"
import { DEEPSEEK_FAILURES } from "./reply/fixtures/deepseek.ts"
import { startFakeProvider } from "./stt/failure-harness.ts"
import type { FakeServer } from "./stt/fake-server.ts"
import { PROVIDER_FIXTURES } from "./stt/fixtures/index.ts"
import { qwenFixture } from "./stt/fixtures/qwen.ts"
import type { ProviderId } from "./stt/types.ts"

let server: FakeServer | undefined
afterEach(async () => void (await server?.close()))

const KEY_NAMES: Record<ProviderId, string> = { "qwen-livetranslate": "DASHSCOPE_API_KEY", elevenlabs: "ELEVENLABS_API_KEY", soniox: "SONIOX_API_KEY", qwen: "DASHSCOPE_API_KEY" }
const respondWith = (status: number, body: unknown): KeyCheckDeps["fetch"] => (async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as unknown as typeof fetch
const httpDeps = (fetch: KeyCheckDeps["fetch"]): KeyCheckDeps => ({ fetch, probeRealtime: async () => ({ kind: "ready" }), timeoutMs: 1000 })

describe("key check against each provider's documented answers", () => {
  for (const fixture of PROVIDER_FIXTURES.filter((candidate) => candidate.httpKeyChecks.length)) {
    describe(fixture.id, () => {
      it.each(fixture.httpKeyChecks)("$name", async ({ status, body, ok, contains }) => {
        const result = await checkKey(KEY_NAMES[fixture.id], "KEY", httpDeps(respondWith(status, body)))
        expect(result.ok).toBe(ok)
        const text = result.ok ? result.detail : result.reason
        for (const word of contains) expect(text).toContain(word)
      })
    })
  }

  describe("deepseek", () => {
    it("balance 200 with money is usable", async () => {
      const result = await checkKey("DEEPSEEK_API_KEY", "KEY", httpDeps(respondWith(200, { is_available: true, balance_infos: [{ currency: "CNY", total_balance: "8.80" }] })))
      expect(result).toMatchObject({ ok: true, detail: expect.stringMatching(/^可用 · 余额 ¥8\.80 · \d+ ms$/), latencyMs: expect.any(Number) })
    })

    it.each(DEEPSEEK_FAILURES)("$name", async ({ status, body, keyCheck }) => {
      const result = await checkKey("DEEPSEEK_API_KEY", "KEY", httpDeps(respondWith(status, body)))
      expect(result.ok).toBe(false)
      for (const word of keyCheck.contains) expect(result).toMatchObject({ reason: expect.stringContaining(word) })
    })
  })
})

describe("DashScope key check against a fake realtime server", () => {
  const probeFake = (): KeyCheckDeps["probeRealtime"] => (_url, apiKey, timeoutMs, sessionUpdate) => probeRealtime(server!.url, apiKey, timeoutMs, sessionUpdate, 300)

  for (const scenario of qwenFixture.scenarios.filter((candidate) => candidate.keyCheck)) {
    it(scenario.name, async () => {
      server = await startFakeProvider(qwenFixture, scenario)
      const result = await checkKey("DASHSCOPE_API_KEY", "KEY", { fetch: respondWith(200, {}), probeRealtime: probeFake(), timeoutMs: 2000 })
      expect(result.ok).toBe(false)
      for (const word of scenario.keyCheck!) expect(result).toMatchObject({ reason: expect.stringContaining(word) })
    })
  }

  it("a healthy account that stays quiet is usable", async () => {
    server = await startFakeProvider(qwenFixture, { name: "healthy", behaviour: { kind: "healthy" }, outcome: "show" })
    const result = await checkKey("DASHSCOPE_API_KEY", "KEY", { fetch: respondWith(200, {}), probeRealtime: probeFake(), timeoutMs: 2000 })
    expect(result).toMatchObject({ ok: true, region: "intl" })
  })
})
