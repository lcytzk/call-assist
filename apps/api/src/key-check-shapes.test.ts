import { describe, expect, it } from "vitest"
import { type KeyCheckDeps, checkKey } from "./key-check.ts"
import { DEEPSEEK_FAILURES } from "./reply/fixtures/deepseek.ts"
import { PROVIDER_FIXTURES } from "./stt/fixtures/index.ts"
import type { ProviderId } from "./stt/types.ts"

const KEY_NAMES: Record<ProviderId, string> = { elevenlabs: "ELEVENLABS_API_KEY", soniox: "SONIOX_API_KEY" }
const respondWith = (status: number, body: unknown): KeyCheckDeps["fetch"] => (async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as unknown as typeof fetch
const httpDeps = (fetch: KeyCheckDeps["fetch"]): KeyCheckDeps => ({ fetch, timeoutMs: 1000 })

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
