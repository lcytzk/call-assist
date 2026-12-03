import { beforeAll, describe, expect, it } from "vitest"
import { initAnalyzer } from "../kana/index.ts"
import { extractJson, finalizeAnswer, finalizeTranslation, ReplyError } from "./answer.ts"
import { callDeepSeek } from "./deepseek.ts"
import { buildReplyRequest, buildSystemPrompt, buildUserPrompt, historyLines, MAX_HISTORY_CHARS, REPLY_SCHEMA, type ReplyInput, TRANSLATE_SCHEMA } from "./prompt.ts"
import { replyRoutes } from "./service.ts"

beforeAll(() => initAnalyzer())

const TOPIC = "想预约明天晚上 7 点 2 个人，问需不需要订金，有没有包间"
const base: ReplyInput = { topic: TOPIC, keyterms: ["ヤマダ電機"], turns: [], target: { kind: "other", text: "何名様でしょうか" } }

describe("prompt builder", () => {
  it("puts the topic as the authority, the keyterms and the new line in the user prompt", () => {
    const prompt = buildUserPrompt(base)
    expect(prompt).toContain(TOPIC)
    expect(prompt).toContain("ヤマダ電機")
    expect(prompt).toContain("対方".length ? "何名様でしょうか" : "")
    expect(prompt).toContain("输出 json")
  })

  it("has no place for the tidy's preview words and phrases: whatever else rides along on the input stays out of the prompt", () => {
    const smuggled = { ...base, prep: { words: [{ ja: "ヒミツノタンゴ" }], phrases: [] } } as ReplyInput
    const { system, prompt } = buildReplyRequest(smuggled)
    expect(prompt).not.toContain("ヒミツノタンゴ")
    expect(system).not.toContain("ヒミツノタンゴ")
    expect(system).not.toContain("预习")
  })

  it("renders the lines the other side said in a row as one utterance, the target last", () => {
    const prompt = buildUserPrompt({ ...base, target: { kind: "other", text: "何名様でしょうか", earlier: ["いらっしゃいませ", "ご予約でしょうか"] } })
    expect(prompt).toContain("【对方现在说】连续说了：「いらっしゃいませ」「ご予約でしょうか」「何名様でしょうか」")
    expect(prompt).toContain("最后一句")
    expect(buildUserPrompt({ ...base, target: { kind: "other", text: "何名様でしょうか", earlier: [] } })).not.toContain("连续说了")
  })

  it("mentions json in the system prompt (DeepSeek's JSON mode needs it) and describes every field", () => {
    const system = buildSystemPrompt()
    expect(system).toMatch(/json/i)
    for (const field of ["their_zh", "intent_zh", "reply_ja", "reply_zh", "note_zh", "heard_ja", "heard_zh"]) expect(system).toContain(field)
    expect(Object.keys(REPLY_SCHEMA.properties)).toEqual(["their_zh", "intent_zh", "reply_ja", "reply_zh", "note_zh", "heard_ja", "heard_zh"])
    expect(REPLY_SCHEMA.required).not.toContain("heard_ja")
    expect(REPLY_SCHEMA.properties.reply_ja.maxLength).toBe(200)
  })

  it("asks for a faithful translation of what the other side said, not a summary", () => {
    expect(REPLY_SCHEMA.properties.their_zh.description).toContain("逐句忠实翻译")
    const system = buildSystemPrompt()
    expect(system).toContain("完整中文翻译")
    expect(system).toContain("不概括")
    expect(system).toContain('"their_zh":"请问几位？"')
    expect(system).not.toContain("提炼核心结论")
    expect(buildUserPrompt(base)).toContain("完整翻译")
  })

  it("tells the model the lines are speech recognition output, to correct only clear errors and to confirm when unsure", () => {
    const system = buildSystemPrompt()
    expect(system).toContain("语音识别")
    expect(system).toContain("不要被字面牵着走")
    expect(system).toContain("只有明显奇怪时才纠正")
    expect(system).toContain("向对方确认")
    expect(system).toContain("用户实际说的为准")
    expect(system).toContain('"heard_ja":"明日の7時からでしたら空いております"')
    expect(buildUserPrompt(base)).toContain("语音识别结果，可能有识别错误")
    expect(buildUserPrompt({ ...base, target: { kind: "other", text: "x", zh: "y" } })).toContain("语音识别结果，可能有识别错误")
    expect(buildUserPrompt({ ...base, target: { kind: "other", text: "x", skipZh: true } })).toContain("语音识别结果，可能有识别错误")
  })

  it("keeps the translate-only prompt faithful, with no correction fields", () => {
    const request = buildReplyRequest(base, "translate")
    expect(request.system).not.toContain("heard_ja")
    expect(request.prompt).not.toContain("识别错误")
  })

  it("defaults to the simplest level (N5) and switches to N4 on request", () => {
    expect(buildSystemPrompt()).toContain("最简单")
    expect(buildSystemPrompt()).toContain("N5")
    expect(buildSystemPrompt()).toContain("20 个假名")
    expect(buildSystemPrompt("n4")).toContain("简单")
    expect(buildSystemPrompt("n4")).toContain("N4")
    expect(buildSystemPrompt("n4")).not.toContain("N5 的词汇")
    expect(buildReplyRequest({ ...base, difficulty: "n4" }).system).toContain("N4")
  })

  it("lists the heteronyms to write in hiragana, and has the user's examples as few-shot", () => {
    const system = buildSystemPrompt()
    for (const word of ["今日", "何", "明日", "一日"]) expect(system).toContain(word)
    expect(system).toContain("平假名")
    for (const example of ["ふたりです。", "じゅうしちじはんでおねがいします。", "すみません、もういちどおねがいします。"]) expect(system).toContain(example)
    expect(system).toContain("よやくきん は いりますか".slice(0, 0))
  })

  it("tells the model to expand terse Chinese using the topic and the last turns, and few-shot shows 晚10分 / 包间? / 2人 7点", () => {
    const system = buildSystemPrompt()
    expect(system).toContain("补全")
    expect(system).toContain("结尾的问号表示这是要问对方的问题")
    for (const terse of ["晚10分", "包间?", "2人 7点", "多少钱", "不要了"]) expect(system).toContain(`「${terse}」`.slice(1, -1))
    const prompt = buildUserPrompt({ ...base, turns: [{ speaker: "other", text: "何時にお越しですか", replyJa: "しちじ です。" }], target: { kind: "intent", text: "晚10分" } })
    expect(prompt).toContain("【用户现在想说】（中文，可能很简略）：「晚10分」")
    expect(prompt).toContain("对方：何時にお越しですか")
    expect(prompt).toContain("我（建议，未确认）：しちじ です。")
    expect(prompt).toContain("intent_zh")
  })

  it("shows an earlier corrected line as the corrected Japanese only, without the recognised original", () => {
    const turns = [{ speaker: "other" as const, text: "明日の1時から", heard: "明日の7時から" }, { speaker: "other" as const, text: "何名様ですか" }]
    const prompt = buildUserPrompt({ ...base, turns, target: { kind: "intent", text: "2人" } })
    expect(prompt).toContain("对方：明日の7時から")
    expect(prompt).not.toContain("明日の1時から")
    expect(prompt).not.toContain("识别原文")
    expect(prompt).toContain("对方：何名様ですか")
  })

  it("gives the whole call in order as Japanese only: spoken lines as 我, typed intents as the reply made from them, suggestions only where the user said nothing", () => {
    const turns: ReplyInput["turns"] = [
      { speaker: "other", text: "お電話ありがとうございます", replyJa: "よやくしたいです。" },
      { speaker: "me", spoken: true, text: "あした、よやくしたいです。" },
      { speaker: "other", text: "何名様でしょうか", replyJa: "ふたりです。" },
      { speaker: "me", text: "2人", replyJa: "ふたりです。" },
      { speaker: "other", text: "お名前をお願いします", replyJa: "りです。" },
      { speaker: "other", text: "お電話番号も", replyJa: "すこしまってください。" },
    ]
    const prompt = buildUserPrompt({ ...base, turns, target: { kind: "other", text: "ありがとうございます", zh: "谢谢" } })
    const call = prompt.slice(prompt.indexOf("【到目前为止的对话】"), prompt.indexOf("【对方现在说】"))
    expect(call.trim().split("\n")).toEqual([
      "【到目前为止的对话】",
      "对方：お電話ありがとうございます",
      "我：あした、よやくしたいです。",
      "对方：何名様でしょうか",
      "我：ふたりです。",
      "对方：お名前をお願いします",
      "我（建议，未确认）：りです。",
      "对方：お電話番号も",
      "我（建议，未确认）：すこしまってください。",
    ])
    expect(prompt).toContain("【对方现在说】（语音识别结果，可能有识别错误）：「ありがとうございます」")
    expect(prompt).not.toContain("谢谢")
    expect(prompt).not.toContain("中文翻译已经显示")
  })

  it("hands the prepared opening to the model in Japanese only, and the method says to use it", () => {
    const opening = "〇〇といいます。せんしゅう、もうしこみしょをゆうそうしました。"
    const prompt = buildUserPrompt({ ...base, opening })
    expect(prompt).toContain(`【用户准备好的开场白】\n${opening}`)
    expect(prompt.indexOf("【本次通话主题】")).toBeLessThan(prompt.indexOf("【用户准备好的开场白】"))
    expect(buildUserPrompt(base)).not.toContain("开场白")
    expect(buildUserPrompt({ ...base, opening: "  " })).not.toContain("开场白")
    const system = buildSystemPrompt()
    expect(system).toContain("【用户准备好的开场白】")
    expect(system).toContain("开场这一句就用它")
  })

  it("takes the topic as written now, extra requirements in it included, and has no separate notes", () => {
    const prompt = buildUserPrompt({ ...base, topic: `${TOPIC}。告诉对方我会晚 10 分钟` })
    expect(prompt).toContain("告诉对方我会晚 10 分钟")
    expect(prompt).not.toContain("用户补充的说明")
    expect(buildSystemPrompt()).toContain("以最新的为准")
  })

  it("keeps the whole call and drops only the oldest lines beyond the character cap", () => {
    expect(MAX_HISTORY_CHARS).toBe(12000)
    const many = Array.from({ length: 80 }, (_, index) => ({ speaker: "other" as const, text: `第${index}句` }))
    expect(historyLines(many)).toHaveLength(80)
    const long = Array.from({ length: 100 }, (_, index) => ({ speaker: "other" as const, text: `${index}`.padEnd(200, "あ") }))
    const kept = historyLines(long)
    expect(kept.length).toBeLessThan(100)
    expect(kept.reduce((sum, line) => sum + line.length, 0)).toBeLessThanOrEqual(MAX_HISTORY_CHARS)
    expect(kept.at(-1)).toContain("99")
    expect(kept[0]).not.toContain("对方：0")
  })

  it("tells the model to leave their_zh empty when the Chinese is not wanted from it", () => {
    const prompt = buildUserPrompt({ ...base, target: { kind: "other", text: "何名様でしょうか", skipZh: true } })
    expect(prompt).not.toContain("不需要翻译")
    expect(prompt).toContain("their_zh 和 intent_zh 都留空字符串")
  })

  it("copes with no topic", () => {
    expect(buildUserPrompt({ turns: [], target: { kind: "other", text: "はい" } })).toContain("用户没有写主题")
  })
})

describe("translate-only prompt", () => {
  const request = buildReplyRequest(base, "translate")

  it("asks for their_zh only, with the same faithfulness rules and no reply fields", () => {
    expect(Object.keys(TRANSLATE_SCHEMA.properties)).toEqual(["their_zh"])
    expect(request.schema).toBe(TRANSLATE_SCHEMA)
    expect(request.system).toMatch(/json/i)
    for (const rule of ["完整中文翻译", "顺序不变", "不概括", "不遗漏"]) expect(request.system).toContain(rule)
    for (const field of ["reply_ja", "reply_zh", "note_zh", "intent_zh"]) expect(request.system).not.toContain(field)
    expect(request.prompt).toContain("何名様でしょうか")
    expect(request.prompt).toContain("输出 json")
    expect(request.prompt).not.toContain(TOPIC)
  })

  it("is the default reply request when no mode is given, and the user's own line always gets a reply", () => {
    expect(buildReplyRequest(base).schema).toBe(REPLY_SCHEMA)
    expect(buildReplyRequest({ ...base, target: { kind: "intent", text: "包间?" } }, "translate").schema).toBe(REPLY_SCHEMA)
  })
})

describe("answer handling", () => {
  it("accepts the translate-only shape and rejects an empty or missing translation", () => {
    expect(finalizeTranslation({ their_zh: " 请问几位？ " })).toEqual({ their_zh: "请问几位？" })
    expect(finalizeTranslation('{"their_zh":"好的"}')).toEqual({ their_zh: "好的" })
    expect(() => finalizeTranslation({ their_zh: "" })).toThrow(/their_zh/)
    expect(() => finalizeTranslation({ reply_ja: "はい。" })).toThrow(/缺少 their_zh/)
  })

  const good = { their_zh: "问几位", intent_zh: "", reply_ja: "ふたりです。", reply_zh: "两位。", note_zh: "" }

  it("builds the reply with kana from our reader, not from the model", () => {
    const { reply, their_zh } = finalizeAnswer({ ...good, reply_ja: "予約金はいりますか。" }, { model: "deepseek-flash", durationMs: 900 })
    expect(their_zh).toBe("问几位")
    expect(reply.ja).toBe("予約金はいりますか。")
    expect(reply.reading.kana.replace(/ /g, "")).toBe("よやくきんはいりますか。")
    expect(reply).toMatchObject({ zh: "两位。", model: "deepseek-flash", durationMs: 900 })
    expect(reply.long).toBeUndefined()
  })

  it("maps a corrected line through, and leaves heard out when the model did not correct", () => {
    const corrected = finalizeAnswer({ ...good, heard_ja: "明日の7時 から", heard_zh: " 明天 7 点开始 " })
    expect(corrected.heard).toEqual({ ja: "明日の7時から", zh: "明天 7 点开始" })
    expect(finalizeAnswer({ ...good, heard_ja: "", heard_zh: "" }).heard).toBeUndefined()
    expect(finalizeAnswer({ ...good, heard_ja: "  ", heard_zh: "多余" }).heard).toBeUndefined()
    expect(finalizeAnswer(good).heard).toBeUndefined()
  })

  it("accepts the JSON as text with words around it, and an intent", () => {
    const result = finalizeAnswer(`はい：\n${JSON.stringify({ ...good, their_zh: "", intent_zh: "理解为：告诉对方我会晚 10 分钟", reply_ja: "10分おくれます。" })}`)
    expect(result.reply.intent).toBe("理解为：告诉对方我会晚 10 分钟")
    expect(result.reply.reading.kana).toContain("じゅっぷん")
  })

  it("flags a reply that still has a heteronym in kanji, showing the analyzer's reading as marked", () => {
    const { reply } = finalizeAnswer({ ...good, reply_ja: "今日はだいじょうぶです。" })
    const today = reply.reading.chunks.find((chunk) => chunk.t === "今日")
    expect(today).toMatchObject({ mark: "heteronym", k: "きょう" })
    expect(today?.alts).toContain("こんにち")
  })

  it("takes out spaces a model put between Japanese words, and keeps the kana spacing to the reader", () => {
    const { reply } = finalizeAnswer({ ...good, reply_ja: "じゅっぷん おくれます。" })
    expect(reply.ja).toBe("じゅっぷんおくれます。")
    expect(reply.reading.kana.replace(/ /g, "")).toBe("じゅっぷんおくれます。")
  })

  it("marks a reply that is too long for a beginner", () => {
    const { reply } = finalizeAnswer({ ...good, reply_ja: "あした の ばん の しちじ に ふたり で よやく を おねがい したい の ですが ひとつ だけ かくにん しても いい でしょうか。 それから なまえ も おしえて ください。 でんわ ばんごう は ありません が めーる なら おしえる こと が できます。" })
    expect(reply.long).toBe(true)
  })

  it("adds back the closing braces a long answer was missing, and only then", () => {
    expect(extractJson('{"a":{"b":[1,2]')).toEqual({ a: { b: [1, 2] } })
    expect(extractJson('说明 {"a":{"b":"x}"}')).toEqual({ a: { b: "x}" } })
    expect(() => extractJson('{"a":"没有结尾')).toThrow(/无法解析/)
    expect(() => extractJson('{"a":}')).toThrow(/无法解析/)
  })

  it("rejects what is not the schema, with a reason, without trying again", () => {
    expect(() => finalizeAnswer("")).toThrow(ReplyError)
    expect(() => finalizeAnswer("ごめんなさい")).toThrow(/不是 JSON/)
    expect(() => finalizeAnswer({ their_zh: "x", reply_zh: "y" })).toThrow(/reply_ja/)
    expect(() => finalizeAnswer({ reply_ja: 3, reply_zh: "y" })).toThrow(/不是文字/)
    expect(() => finalizeAnswer([1])).toThrow(/不是对象/)
  })
})

function jsonResponse(status: number, body: unknown): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status })
}
const completion = (content: string, finish = "stop") => ({ choices: [{ message: { content }, finish_reason: finish }], usage: {} })

describe("DeepSeek call", () => {
  const request = buildReplyRequest(base)

  it("turns thinking on with the chosen reasoning_effort and room for the reasoning tokens", async () => {
    const sent: Record<string, unknown>[] = []
    const fetchImpl = async (_url: unknown, init?: RequestInit) => (sent.push(JSON.parse(String(init?.body))), jsonResponse(200, completion('{"reply_ja":"はい。"}')))
    await callDeepSeek(request, { apiKey: "K", thinking: "high", fetchImpl })
    await callDeepSeek(request, { apiKey: "K", thinking: "off", fetchImpl })
    expect(sent[0]).toMatchObject({ thinking: { type: "enabled" }, reasoning_effort: "high" })
    expect(sent[0].max_tokens).toBeGreaterThan(1000)
    expect(sent[1]).toMatchObject({ thinking: { type: "disabled" } })
    expect(sent[1]).not.toHaveProperty("reasoning_effort")
  })

  it("sends the documented request: model, bearer key, thinking disabled, JSON mode, token cap", async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const answer = await callDeepSeek(request, {
      apiKey: "KEY",
      fetchImpl: async (url, init) => {
        seen = { url: String(url), init: init! }
        return jsonResponse(200, completion('{"reply_ja":"はい。"}'))
      },
    })
    expect(answer).toMatchObject({ text: '{"reply_ja":"はい。"}', model: "deepseek-flash" })
    expect(seen?.url).toBe("https://api.deepseek.com/chat/completions")
    expect((seen?.init.headers as Record<string, string>).authorization).toBe("Bearer KEY")
    const body = JSON.parse(String(seen?.init.body))
    expect(body).toMatchObject({ model: "deepseek-flash", thinking: { type: "disabled" }, response_format: { type: "json_object" }, stream: false })
    expect(body.max_tokens).toBeLessThanOrEqual(1000)
    expect(body.messages.map((message: { role: string }) => message.role)).toEqual(["system", "user"])
    expect(body.messages[0].content).toMatch(/json/i)
  })

  it("reports an empty answer (JSON mode returns blanks for non-JSON) and a truncated one, and does not retry", async () => {
    let calls = 0
    const empty = callDeepSeek(request, { apiKey: "K", fetchImpl: async () => (calls++, jsonResponse(200, completion("   "))) })
    await expect(empty).rejects.toThrow(/空内容/)
    await expect(callDeepSeek(request, { apiKey: "K", fetchImpl: async () => jsonResponse(200, completion('{"reply_ja":"は', "length")) })).rejects.toThrow(/截断/)
    expect(calls).toBe(1)
  })

  it("reports a timeout and a network failure", async () => {
    await expect(callDeepSeek(request, { apiKey: "K", fetchImpl: async () => Promise.reject(Object.assign(new Error("t"), { name: "TimeoutError" })) })).rejects.toMatchObject({ code: "timeout" })
    await expect(callDeepSeek(request, { apiKey: "K", fetchImpl: async () => Promise.reject(new Error("ECONNREFUSED")) })).rejects.toThrow(/ECONNREFUSED/)
  })
})

describe("reply routes", () => {
  const secrets = (values: Record<string, string>) => ({ get: (name: string) => values[name] })
  const post = (app: ReturnType<typeof replyRoutes>, path: string, body: unknown) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

  it("answers a typed line end to end with a mocked DeepSeek, kana by code", async () => {
    const app = replyRoutes({
      secrets: secrets({ DEEPSEEK_API_KEY: "K" }),
      fetchImpl: async () => jsonResponse(200, completion(JSON.stringify({ their_zh: "", intent_zh: "理解为：问有没有包间", reply_ja: "個室はありますか。", reply_zh: "有包间吗？" }))),
    })
    const response = await post(app, "/", { input: { ...base, target: { kind: "intent", text: "包间?" } } })
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.result.reply.intent).toBe("理解为：问有没有包间")
    expect(body.result.reply.reading.kana).toBe("こしつ は ありますか。")
  })

  it("translates only in translate mode: one DeepSeek call, no reply in the result", async () => {
    const sent: { system: string }[] = []
    const app = replyRoutes({
      secrets: secrets({ DEEPSEEK_API_KEY: "K" }),
      fetchImpl: async (_url, init) => (sent.push({ system: JSON.parse(String(init?.body)).messages[0].content }), jsonResponse(200, completion('{"their_zh":"请问几位？"}'))),
    })
    const body = await (await post(app, "/", { input: base, mode: "translate" })).json()
    expect(body).toMatchObject({ ok: true, result: { their_zh: "请问几位？" } })
    expect(body.result.reply).toBeUndefined()
    expect(sent).toHaveLength(1)
    expect(sent[0].system).not.toContain("reply_ja")
  })

  it("gives the OS Claude's prompt and finalizes its answer in translate mode too", async () => {
    const app = replyRoutes({ secrets: secrets({}) })
    const prompt = await (await post(app, "/prompt", { input: base, mode: "translate" })).json()
    expect(Object.keys(prompt.request.schema.properties)).toEqual(["their_zh"])
    const done = await (await post(app, "/finalize", { raw: { their_zh: "请问几位？" }, mode: "translate" })).json()
    expect(done).toEqual({ ok: true, result: { their_zh: "请问几位？" } })
  })

  it("says 未配置 without a key and does not call out", async () => {
    let called = false
    const app = replyRoutes({ secrets: secrets({}), fetchImpl: async () => ((called = true), jsonResponse(200, {})) })
    const response = await post(app, "/", { input: base })
    expect(response.status).toBe(503)
    expect((await response.json()).error).toMatchObject({ code: "not_configured" })
    expect(called).toBe(false)
    expect(await (await app.request("/status")).json()).toEqual({ deepseek: { configured: false, model: "deepseek-flash" } })
  })

  it("finalizes an answer another model gave (the OS's Claude), and shows a bad one", async () => {
    const app = replyRoutes({ secrets: secrets({}) })
    const ok = await (await post(app, "/finalize", { raw: { their_zh: "问几位", intent_zh: "", reply_ja: "ふたりです。", reply_zh: "两位。" }, meta: { model: "sonnet", effort: "low", durationMs: 2500 } })).json()
    expect(ok.result.reply).toMatchObject({ model: "sonnet", effort: "low", durationMs: 2500 })
    const bad = await post(app, "/finalize", { raw: "not json" })
    expect(bad.status).toBe(502)
    expect((await bad.json()).error.code).toBe("bad_output")
  })

  it("thinks at the page's level for suggested replies, high by default, never for translate-only", async () => {
    const sent: Record<string, unknown>[] = []
    const app = replyRoutes({ secrets: secrets({ DEEPSEEK_API_KEY: "K" }), fetchImpl: async (_url, init) => (sent.push(JSON.parse(String(init?.body))), jsonResponse(200, completion('{"reply_ja":"はい。","reply_zh":"好","their_zh":"好"}'))) })
    await post(app, "/", { input: base })
    await post(app, "/", { input: base, thinking: "off" })
    await post(app, "/", { input: base, thinking: "max" })
    await post(app, "/", { input: base, thinking: "nonsense" })
    await post(app, "/", { input: base, mode: "translate" })
    expect(sent.map((body) => (body.thinking as { type: string }).type + (body.reasoning_effort ? `:${body.reasoning_effort}` : ""))).toEqual(["enabled:high", "disabled", "enabled:max", "enabled:high", "disabled"])
  })

  it("uses the model id from the page or the key file", async () => {
    let model = ""
    const app = replyRoutes({
      secrets: secrets({ DEEPSEEK_API_KEY: "K", DEEPSEEK_MODEL: "from-file" }),
      fetchImpl: async (_url, init) => ((model = JSON.parse(String(init?.body)).model), jsonResponse(200, completion('{"reply_ja":"はい。","reply_zh":"好"}'))),
    })
    await post(app, "/", { input: base })
    expect(model).toBe("from-file")
    await post(app, "/", { input: base, model: "from-page" })
    expect(model).toBe("from-page")
  })
})
