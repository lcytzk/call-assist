import { beforeAll, describe, expect, it } from "vitest"
import { initAnalyzer } from "../kana/index.ts"
import { DEEPSEEK_BAD_COMPLETIONS, DEEPSEEK_FAILURES } from "./fixtures/deepseek.ts"
import type { ReplyInput } from "./prompt.ts"
import { replyRoutes } from "./service.ts"

beforeAll(() => initAnalyzer())

const input: ReplyInput = { topic: "预约", keyterms: [], turns: [], target: { kind: "other", text: "何名様でしょうか" } }
const asResponse = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })

async function askPage(fetchImpl: typeof fetch) {
  const app = replyRoutes({ secrets: { get: (name) => (name === "DEEPSEEK_API_KEY" ? "KEY" : undefined) }, fetchImpl })
  const response = await app.request("/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input }) })
  return (await response.json()) as { ok: boolean; error?: { code: string; message: string } }
}

describe("what the page gets when DeepSeek fails", () => {
  it.each(DEEPSEEK_FAILURES)("$name", async ({ status, body, reply }) => {
    const answer = await askPage((async () => asResponse(status, body)) as unknown as typeof fetch)
    expect(answer.ok).toBe(false)
    expect(answer.error?.code).toBe(reply.code)
    for (const word of reply.contains) expect(answer.error?.message).toContain(word)
  })

  it.each(DEEPSEEK_BAD_COMPLETIONS)("$name", async ({ body, contains }) => {
    const answer = await askPage((async () => asResponse(200, body)) as unknown as typeof fetch)
    expect(answer.ok).toBe(false)
    expect(answer.error?.code).toBe("bad_output")
    for (const word of contains) expect(answer.error?.message).toContain(word)
  })

  it("a timeout and a refused connection are named as such", async () => {
    const timedOut = await askPage((async () => Promise.reject(Object.assign(new Error("t"), { name: "TimeoutError" }))) as unknown as typeof fetch)
    expect(timedOut.error).toMatchObject({ code: "timeout", message: expect.stringContaining("超时") })
    const refused = await askPage((async () => Promise.reject(new Error("ECONNREFUSED"))) as unknown as typeof fetch)
    expect(refused.error?.message).toMatch(/连不上 DeepSeek.*ECONNREFUSED/)
  })

  it("says what to configure when there is no key, without calling out", async () => {
    const app = replyRoutes({ secrets: { get: () => undefined }, fetchImpl: (async () => Promise.reject(new Error("must not be called"))) as unknown as typeof fetch })
    const response = await app.request("/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input }) })
    expect(((await response.json()) as { error: { message: string } }).error.message).toContain("DEEPSEEK_API_KEY")
  })
})
