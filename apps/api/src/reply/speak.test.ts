import { beforeAll, describe, expect, it } from "vitest"
import { initAnalyzer } from "../kana/index.ts"
import { buildSpeakPrompt, buildSpeakRequest, buildSpeakSystemPrompt, finalizeSpeak } from "./speak.ts"
import { replyRoutes } from "./service.ts"

beforeAll(() => initAnalyzer())

const input = {
  text: "我想预约明天晚上七点，两个人",
  topic: "预约明天晚上 7 点 2 个人",
  keyterms: ["ヤマダ電機"],
  turns: [
    { speaker: "other" as const, text: "お電話ありがとうございます" },
    { speaker: "me" as const, text: "もしもし", spoken: true },
  ],
  difficulty: "n5" as const,
}

describe("the prompt for having Chinese said in Japanese", () => {
  it("carries the topic, the key words, the call so far and the Chinese to translate", () => {
    const prompt = buildSpeakPrompt(input)
    expect(prompt).toContain("预约明天晚上 7 点 2 个人")
    expect(prompt).toContain("ヤマダ電機")
    expect(prompt).toContain("对方：お電話ありがとうございます")
    expect(prompt).toContain("我：もしもし")
    expect(prompt).toContain("我想预约明天晚上七点，两个人")
    expect(prompt).toContain("json")
  })

  it("follows the difficulty and leaves the back-translation out when it is off", () => {
    expect(buildSpeakSystemPrompt("n5")).toContain("N5")
    expect(buildSpeakSystemPrompt("n4")).toContain("N4")
    expect(buildSpeakSystemPrompt("n5", false)).toContain("back_zh：留空字符串")
    expect(buildSpeakRequest(input).schema.required).toEqual(["ja", "back_zh"])
  })

  it("asks only for ja, back_zh and a note: the kana is computed by code", () => {
    expect(Object.keys(buildSpeakRequest(input).schema.properties)).toEqual(["ja", "back_zh", "note_zh"])
  })
})

describe("the model's answer", () => {
  it("is read into Japanese, its back-translation and a reading computed by code", () => {
    const result = finalizeSpeak('{"ja":"あした、7時にふたりでよやくをおねがいします。","back_zh":"明天 7 点，两个人，拜托预约。","note_zh":""}', { model: "m", durationMs: 5 })
    expect(result).toMatchObject({ ja: "あした、7時にふたりでよやくをおねがいします。", zh: "明天 7 点，两个人，拜托预约。", model: "m" })
    expect(result.note).toBeUndefined()
    expect(result.reading.kana).toContain("しちじ")
  })

  it("takes the object out of words around it and removes spaces between Japanese characters", () => {
    expect(finalizeSpeak('好的：{"ja":"こしつ は ありますか。","back_zh":"有包间吗？"}').ja).toBe("こしつはありますか。")
  })

  it.each([
    ["not json", "没问题", /JSON/],
    ["no ja", '{"back_zh":"好"}', /ja/],
    ["Chinese instead of Japanese", '{"ja":"好的没问题","back_zh":"好的"}', /不是日语/],
    ["too long", `{"ja":"${"あ".repeat(200)}","back_zh":"长"}`, /太长/],
    ["no back-translation", '{"ja":"はい。","back_zh":""}', /back_zh/],
    ["not text", '{"ja":["はい"],"back_zh":"好"}', /ja/],
  ])("is refused when it is %s", (_name, raw, message) => {
    expect(() => finalizeSpeak(raw)).toThrow(message)
  })

  it("accepts an empty back-translation when it was not asked for", () => {
    expect(finalizeSpeak('{"ja":"はい。","back_zh":""}', {}, false).zh).toBe("")
  })

  it("marks a long line", () => {
    const ja = "ありがとうございます。".repeat(8)
    expect(finalizeSpeak(JSON.stringify({ ja, back_zh: "谢谢" })).long).toBe(true)
  })
})

describe("the route", () => {
  it("makes exactly one DeepSeek call for one line, with thinking off", async () => {
    const bodies: Record<string, unknown>[] = []
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ja":"こしつはありますか。","back_zh":"有包间吗？"}' }, finish_reason: "stop" }] }), { status: 200 })
    }) as typeof fetch
    const routes = replyRoutes({ secrets: { get: (name) => (name === "DEEPSEEK_API_KEY" ? "K" : undefined) }, fetchImpl })
    const response = await routes.request("/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input }) })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, result: { ja: "こしつはありますか。", zh: "有包间吗？" } })
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ thinking: { type: "disabled" } })
  })

  it("explains a missing key and rejects an empty line", async () => {
    const routes = replyRoutes({ secrets: { get: () => undefined } })
    const post = (body: unknown) => routes.request("/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    expect((await post({ input })).status).toBe(503)
    expect((await post({ input: { ...input, text: " " } })).status).toBe(400)
  })

  it("serves the prompt and the checking for the page's own model call", async () => {
    const routes = replyRoutes({ secrets: { get: () => undefined } })
    const prompt = await routes.request("/speak/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input }) })
    expect((await prompt.json()) as { request: { prompt: string } }).toMatchObject({ ok: true })
    const finalized = await routes.request("/speak/finalize", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ raw: { ja: "はい。", back_zh: "好。" } }) })
    expect(await finalized.json()).toMatchObject({ ok: true, result: { ja: "はい。" } })
  })
})
