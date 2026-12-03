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

  it("a timeout while the body is still coming is named as a timeout, not the raw abort text", async () => {
    const slowBody = (async () => ({ ok: true, status: 200, text: () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")) })) as unknown as typeof fetch
    const answer = await askPage(slowBody)
    expect(answer.error).toEqual({ code: "timeout", message: "DeepSeek 超时没有回答（20 秒）" })
  })

  it("tidy waits 90 s, not the reply's 20 s", async () => {
    const app = replyRoutes({ secrets: { get: (name) => (name === "DEEPSEEK_API_KEY" ? "KEY" : undefined) }, fetchImpl: (async () => ({ ok: true, status: 200, text: () => Promise.reject(new DOMException("t", "TimeoutError")) })) as unknown as typeof fetch })
    const response = await app.request("/tidy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic: "想预约明天晚上 7 点 2 个人，问需不需要订金" }) })
    expect(((await response.json()) as { error: { message: string } }).error.message).toBe("DeepSeek 超时没有回答（90 秒）")
  })

  it("a body that breaks off for another reason is a Chinese connection error", async () => {
    const broken = (async () => ({ ok: true, status: 200, text: () => Promise.reject(new Error("terminated")) })) as unknown as typeof fetch
    const answer = await askPage(broken)
    expect(answer.error).toMatchObject({ code: "failed", message: expect.stringMatching(/^连不上 DeepSeek.*terminated/) })
  })

  it("logs one line per call without the prompt or the key", async () => {
    const lines: string[] = []
    const app = replyRoutes({ secrets: { get: (name) => (name === "DEEPSEEK_API_KEY" ? "SECRET-KEY" : undefined) }, log: (line) => lines.push(line), fetchImpl: (async () => asResponse(500, "x")) as unknown as typeof fetch })
    await app.request("/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input }) })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^\[deepseek\] reply model=\S+ thinking=high prompt=\d+ chars \d+ ms failed$/)
    expect(lines[0]).not.toContain("SECRET-KEY")
    expect(lines[0]).not.toContain("何名様")
  })

  it("says what to configure when there is no key, without calling out", async () => {
    const app = replyRoutes({ secrets: { get: () => undefined }, fetchImpl: (async () => Promise.reject(new Error("must not be called"))) as unknown as typeof fetch })
    const response = await app.request("/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input }) })
    expect(((await response.json()) as { error: { message: string } }).error.message).toContain("DEEPSEEK_API_KEY")
  })
})
