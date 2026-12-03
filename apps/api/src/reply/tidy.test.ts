import { beforeAll, describe, expect, it } from "vitest"
import { initAnalyzer } from "../kana/index.ts"
import { ReplyError } from "./answer.ts"
import { DEEPSEEK_FAILURES } from "./fixtures/deepseek.ts"
import { buildReplyRequest, LEVELS } from "./prompt.ts"
import { replyRoutes } from "./service.ts"
import { buildTidyRequest, finalizeOpening, finalizeTidy, MAX_OPENING_SENTENCES, MAX_PREP_PHRASES, MAX_PREP_WORDS, MAX_TIDY_INPUT_CHARS, TIDY_SCHEMA } from "./tidy.ts"
import { inventedNumbers } from "./tidy-numbers.ts"

beforeAll(() => initAnalyzer())

const PREP_RAW = {
  words: [{ ja: "予約", zh: "预约" }, { ja: "個室", zh: "包间" }],
  phrases: [{ ja: "予約を お願いします。", zh: "我想预约。", when_zh: "说明来意" }, { ja: "もう一度お願いします。", zh: "请再说一遍。", when_zh: "没听清时" }],
}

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
    expect(Object.keys(TIDY_SCHEMA.properties)).toEqual(["tidy", "prep", "opening"])
  })

  it("asks for prep as suggestions the no-invention rules do not bind, kept apart from the tidy rules", () => {
    expect(system).toContain("prep")
    expect(system).toContain("不限制它")
    expect(system).toContain("もしもし")
    expect(system).toContain(`${MAX_PREP_WORDS} 个左右`)
    expect(system).toContain(`${MAX_PREP_PHRASES} 句左右`)
    expect(system).toContain("when_zh")
    expect(system.indexOf("整理的严格规则（只适用于 tidy")).toBeLessThan(system.indexOf("【二、prep"))
    expect(Object.keys(TIDY_SCHEMA.properties.prep.properties)).toEqual(["words", "phrases"])
  })

  it("puts the configured difficulty's rules in the prompt, n5 by default", () => {
    expect(system).toContain(LEVELS.n5)
    expect(system).not.toContain(LEVELS.n4)
    expect(buildTidyRequest(MESSY, "n4").system).toContain(LEVELS.n4)
    expect(buildTidyRequest(MESSY, "n4").system).not.toContain(LEVELS.n5)
  })

  it("asks for hiragana on the same ambiguous-reading words as replies", () => {
    expect(system).toContain("明日")
    expect(buildReplyRequest({ turns: [], target: { kind: "intent", text: "x" } }).system).toContain("明日")
  })

  it("carries the original untouched", () => {
    expect(prompt).toContain(MESSY)
    expect(prompt).toContain("输出 json")
  })
})

describe("tidy answer", () => {
  it("accepts an object or text around it and trims", () => {
    expect(finalizeTidy({ tidy: ` ${TIDY} ` }).tidy).toBe(TIDY)
    expect(finalizeTidy(`好的：${JSON.stringify({ tidy: TIDY })}`).tidy).toBe(TIDY)
  })

  it.each([
    ["not an object", "[]"],
    ["missing field", '{"other":"x"}'],
    ["empty text", '{"tidy":"  "}'],
    ["not text", '{"tidy":3}'],
    ["not json", "整理好了"],
  ])("rejects %s as bad output", (_name, raw) => {
    expect(() => finalizeTidy(raw)).toThrow(ReplyError)
    try {
      finalizeTidy(raw)
    } catch (error) {
      expect((error as ReplyError).code).toBe("bad_output")
    }
  })

  it("parses prep, drops the spaces a model put in, and reads every ja with our reader", () => {
    const { prep } = finalizeTidy({ tidy: TIDY, prep: PREP_RAW })
    expect(prep.words.map((word) => word.ja)).toEqual(["予約", "個室"])
    expect(prep.words[0].reading.kana.replace(/ /g, "")).toBe("よやく")
    expect(prep.words[0].reading.chunks.some((chunk) => chunk.t === "予約" && chunk.k === "よやく")).toBe(true)
    expect(prep.phrases[0]).toMatchObject({ ja: "予約をお願いします。", zh: "我想预约。", when: "说明来意" })
    expect(prep.phrases[0].reading.kana.replace(/ /g, "")).toBe("よやくをおねがいします。")
  })

  it.each([
    ["no prep", { tidy: TIDY }],
    ["prep not an object", { tidy: TIDY, prep: "单词" }],
    ["lists not arrays", { tidy: TIDY, prep: { words: "a", phrases: 3 } }],
    ["entries without ja or zh", { tidy: TIDY, prep: { words: [{ ja: "予約" }, { zh: "预约" }, null, "x", { ja: "", zh: "空" }], phrases: [{}] } }],
  ])("still returns the tidy text when %s, with an empty prep", (_name, raw) => {
    expect(finalizeTidy(raw)).toEqual({ tidy: TIDY, prep: { words: [], phrases: [] } })
  })

  it("keeps the good entries next to invalid ones, drops repeats and caps the lists", () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ ja: `たんご${index}`, zh: `词${index}`, when_zh: "" }))
    const { prep } = finalizeTidy({ tidy: TIDY, prep: { words: [{ ja: "予約", zh: "预约" }, { ja: "予約", zh: "重复" }, { zh: "没有日语" }, ...many], phrases: many } })
    expect(prep.words).toHaveLength(MAX_PREP_WORDS)
    expect(prep.words[0]).toMatchObject({ ja: "予約", zh: "预约" })
    expect(prep.words.filter((word) => word.ja === "予約")).toHaveLength(1)
    expect(prep.phrases).toHaveLength(MAX_PREP_PHRASES)
  })

  it("keeps a result with numbers the original lacks; the page flags them for the user to check", () => {
    expect(finalizeTidy({ tidy: "- 明天晚上 19:00，预算 8000" }).tidy).toContain("19:00")
    expect(inventedNumbers(MESSY, TIDY)).toEqual([])
    expect(inventedNumbers("下午７点", "- 19:00")).toEqual(["19", "00"])
    expect(inventedNumbers(MESSY, "- 预算 8000")).toEqual(["8000"])
  })
})

describe("tidy routes", () => {
  const secrets = (values: Record<string, string>) => ({ get: (name: string) => values[name] })
  const post = (app: ReturnType<typeof replyRoutes>, path: string, body: unknown) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const completion = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }))

  it("asks for an opening only when the situation has to be told, in a block apart from tidy and prep", () => {
    const { system } = buildTidyRequest(MESSY)
    expect(system).toContain("【三、opening")
    for (const part of ["问询", "我是谁", "〇〇", "背景", "目的", "不需要，整个 opening 省略", `3 到 ${MAX_OPENING_SENTENCES} 句`, "不受这个限制"]) expect(system).toContain(part)
    expect(system.indexOf("【二、prep")).toBeLessThan(system.indexOf("【三、opening"))
    expect(Object.keys(TIDY_SCHEMA.properties.opening.properties)).toEqual(["sentences", "note_zh"])
    expect(TIDY_SCHEMA.required).toEqual(["tidy", "prep"])
  })

  it("reads an opening sentence by sentence with our reader, and keeps the note", () => {
    const result = finalizeTidy({
      tidy: TIDY,
      prep: PREP_RAW,
      opening: { sentences: [{ ja: "〇〇 といいます。", zh: "我叫〇〇。" }, { ja: "せんしゅう、申込書を郵送しました。", zh: "上周我邮寄了申请表。" }], note_zh: "名字要自己补上" },
    })
    expect(result.opening?.sentences.map((sentence) => sentence.ja)).toEqual(["〇〇といいます。", "せんしゅう、申込書を郵送しました。"])
    expect(result.opening?.sentences[1].reading.kana.replace(/ /g, "")).toContain("もうしこみしょ")
    expect(result.opening?.note).toBe("名字要自己补上")
  })

  it.each([
    ["no opening", { tidy: TIDY }],
    ["null opening", { tidy: TIDY, opening: null }],
    ["opening without sentences", { tidy: TIDY, opening: { note_zh: "x" } }],
    ["sentences all invalid", { tidy: TIDY, opening: { sentences: [{ ja: "はい。" }, { zh: "好" }, null, "x"] } }],
  ])("has no opening when %s, and still returns the tidy", (_name, raw) => {
    const result = finalizeTidy(raw)
    expect(result.tidy).toBe(TIDY)
    expect(result).not.toHaveProperty("opening")
  })

  it("caps the sentences, drops over-long ones and omits an empty note", () => {
    const sentences = Array.from({ length: 9 }, (_, index) => ({ ja: `いち${index}です。`, zh: `第${index}句` }))
    const opening = finalizeOpening({ sentences: [...sentences, { ja: "あ".repeat(100), zh: "太长" }], note_zh: "  " })!
    expect(opening.sentences).toHaveLength(MAX_OPENING_SENTENCES)
    expect(opening).not.toHaveProperty("note")
  })

  it("makes exactly one DeepSeek call and returns the tidy text", async () => {
    let calls = 0
    const app = replyRoutes({ secrets: secrets({ DEEPSEEK_API_KEY: "K" }), fetchImpl: async () => (calls++, completion(JSON.stringify({ tidy: TIDY }))) })
    const body = await (await post(app, "/tidy", { topic: MESSY })).json()
    expect(body).toMatchObject({ ok: true, tidy: TIDY, prep: { words: [], phrases: [] } })
    expect(calls).toBe(1)
  })

  it("passes the difficulty into the prompt and returns the prep with readings, in one call", async () => {
    const sent: string[] = []
    const app = replyRoutes({
      secrets: secrets({ DEEPSEEK_API_KEY: "K" }),
      fetchImpl: (async (_url: unknown, init: { body: string }) => (sent.push(init.body), completion(JSON.stringify({ tidy: TIDY, prep: PREP_RAW })))) as unknown as typeof fetch,
    })
    const body = await (await post(app, "/tidy", { topic: MESSY, difficulty: "n4" })).json()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain(LEVELS.n4.slice(0, 20))
    expect(body.prep.words[0].reading.kana).toBe("よやく")
    expect((await (await post(app, "/tidy", { topic: MESSY })).json()).ok).toBe(true)
    expect(sent[1]).toContain(LEVELS.n5.slice(0, 20))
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

  it("gives the OS Claude's prompt and finalizes its answer with the same shape check", async () => {
    const app = replyRoutes({ secrets: secrets({}) })
    const prompt = await (await post(app, "/tidy/prompt", { topic: MESSY })).json()
    expect(prompt.request.prompt).toContain(MESSY)
    expect(Object.keys(prompt.request.schema.properties)).toEqual(["tidy", "prep", "opening"])
    expect(prompt.request.system).toContain(LEVELS.n5)
    const n4 = await (await post(app, "/tidy/prompt", { topic: MESSY, difficulty: "n4" })).json()
    expect(n4.request.system).toContain(LEVELS.n4)
    expect(await (await post(app, "/tidy/finalize", { raw: { tidy: TIDY } })).json()).toMatchObject({ ok: true, tidy: TIDY, prep: { words: [], phrases: [] } })
    const withOpening = await (await post(app, "/tidy/finalize", { raw: { tidy: TIDY, opening: { sentences: [{ ja: "〇〇です。", zh: "我是〇〇。" }] } } })).json()
    expect(withOpening.opening.sentences[0]).toMatchObject({ ja: "〇〇です。", zh: "我是〇〇。" })
    const withPrep = await (await post(app, "/tidy/finalize", { raw: { tidy: TIDY, prep: PREP_RAW } })).json()
    expect(withPrep.prep.phrases[1].reading.kana.replace(/ /g, "")).toBe("もういちどおねがいします。")
    const bad = await post(app, "/tidy/finalize", { raw: { nope: 1 } })
    expect(bad.status).toBe(502)
    expect((await bad.json()).error.code).toBe("bad_output")
  })
})
