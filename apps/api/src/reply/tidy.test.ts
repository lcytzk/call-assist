import { describe, expect, it } from "vitest"
import { ReplyError } from "./answer.ts"
import { DEEPSEEK_FAILURES } from "./fixtures/deepseek.ts"
import { replyRoutes } from "./service.ts"
import { buildTidyRequest, finalizeTidy, inventedNumbers, MAX_TIDY_INPUT_CHARS, TIDY_SCHEMA } from "./tidy.ts"

const MESSY = "明天晚上7点 两个人 想坐包间 要是没有包间也行 吧台不要 预算一个人5000以内 我叫梁 电话080xxxx 问下要不要订金 能不能带小孩 小孩3岁"
const TIDY = "要办的事\n- 预约明天晚上 7 点，两个人\n- 想坐包间，没有包间也行，吧台不要\n我的信息\n- 我叫梁，电话 080xxxx\n- 预算一个人 5000 以内，小孩 3 岁\n想问的问题\n- 要不要订金\n- 能不能带小孩"

describe("tidy prompt", () => {
  const { system, prompt } = buildTidyRequest(MESSY)

  it("forbids new facts, dropping anything and rewriting names or numbers", () => {
    expect(system).toContain("不增加原文里没有的任何事实")
    expect(system).toContain("不丢掉原文的任何信息")
    expect(system).toContain("保持用户原样的写法")
    expect(system).toContain("只调整顺序、归类和措辞")
  })

  it("names the headings, asks for plain text bullets and for json", () => {
    for (const heading of ["要办的事", "我的信息", "要求与底线", "想问的问题", "其他"]) expect(system).toContain(heading)
    expect(system).toContain("「- 」")
    expect(system).toMatch(/json/i)
    expect(Object.keys(TIDY_SCHEMA.properties)).toEqual(["tidy"])
  })

  it("carries the original untouched", () => {
    expect(prompt).toContain(MESSY)
    expect(prompt).toContain("输出 json")
  })
})

describe("tidy answer", () => {
  it("accepts an object or text around it and trims", () => {
    expect(finalizeTidy({ tidy: ` ${TIDY} ` }, MESSY).tidy).toBe(TIDY)
    expect(finalizeTidy(`好的：${JSON.stringify({ tidy: TIDY })}`, MESSY).tidy).toBe(TIDY)
  })

  it.each([
    ["not an object", "[]"],
    ["missing field", '{"other":"x"}'],
    ["empty text", '{"tidy":"  "}'],
    ["not text", '{"tidy":3}'],
    ["not json", "整理好了"],
  ])("rejects %s as bad output", (_name, raw) => {
    expect(() => finalizeTidy(raw, MESSY)).toThrow(ReplyError)
    try {
      finalizeTidy(raw, MESSY)
    } catch (error) {
      expect((error as ReplyError).code).toBe("bad_output")
    }
  })

  it("rejects numbers the original does not have, however they are written", () => {
    expect(inventedNumbers(MESSY, TIDY)).toEqual([])
    expect(inventedNumbers("下午７点", "- 19:00")).toEqual(["19", "00"])
    expect(() => finalizeTidy({ tidy: "- 明天晚上 7 点，预算 8000" }, MESSY)).toThrow(/8000/)
  })
})

describe("tidy routes", () => {
  const secrets = (values: Record<string, string>) => ({ get: (name: string) => values[name] })
  const post = (app: ReturnType<typeof replyRoutes>, path: string, body: unknown) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const completion = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }))

  it("makes exactly one DeepSeek call and returns the tidy text", async () => {
    let calls = 0
    const app = replyRoutes({ secrets: secrets({ DEEPSEEK_API_KEY: "K" }), fetchImpl: async () => (calls++, completion(JSON.stringify({ tidy: TIDY }))) })
    const body = await (await post(app, "/tidy", { topic: MESSY })).json()
    expect(body).toMatchObject({ ok: true, tidy: TIDY })
    expect(calls).toBe(1)
  })

  it("says what to configure without a key and calls nothing", async () => {
    const app = replyRoutes({ secrets: secrets({}), fetchImpl: async () => Promise.reject(new Error("must not be called")) })
    const response = await post(app, "/tidy", { topic: MESSY })
    expect(response.status).toBe(503)
    expect((await response.json()).error.code).toBe("not_configured")
  })

  it("rejects an empty or oversized topic before calling out", async () => {
    const app = replyRoutes({ secrets: secrets({ DEEPSEEK_API_KEY: "K" }), fetchImpl: async () => Promise.reject(new Error("must not be called")) })
    expect((await post(app, "/tidy", { topic: "  " })).status).toBe(400)
    const long = await post(app, "/tidy", { topic: "字".repeat(MAX_TIDY_INPUT_CHARS + 1) })
    expect(long.status).toBe(400)
    expect((await long.json()).error.message).toContain("太长")
  })

  it.each(DEEPSEEK_FAILURES)("passes on the DeepSeek failure: $name", async ({ status, body, reply }) => {
    const app = replyRoutes({ secrets: secrets({ DEEPSEEK_API_KEY: "K" }), fetchImpl: (async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as unknown as typeof fetch })
    const answer = await (await post(app, "/tidy", { topic: MESSY })).json()
    expect(answer.error.code).toBe(reply.code)
    for (const word of reply.contains) expect(answer.error.message).toContain(word)
  })

  it("gives the OS Claude's prompt and finalizes its answer with the same checks", async () => {
    const app = replyRoutes({ secrets: secrets({}) })
    const prompt = await (await post(app, "/tidy/prompt", { topic: MESSY })).json()
    expect(prompt.request.prompt).toContain(MESSY)
    expect(Object.keys(prompt.request.schema.properties)).toEqual(["tidy"])
    expect(await (await post(app, "/tidy/finalize", { raw: { tidy: TIDY }, original: MESSY })).json()).toMatchObject({ ok: true, tidy: TIDY })
    const invented = await post(app, "/tidy/finalize", { raw: { tidy: "- 预算 9999" }, original: MESSY })
    expect(invented.status).toBe(502)
    expect((await invented.json()).error.code).toBe("bad_output")
  })
})
