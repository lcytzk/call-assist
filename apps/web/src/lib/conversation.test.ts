import type { Reading } from "@api/kana/types"
import type { ReplyInput, ReplyMode } from "@api/reply/types"
import type { ServerMessage, TranscriptEntry } from "@api/types"
import { describe, expect, it, vi } from "vitest"
import { Conversation, type ConversationContext, currentReplyEntry, isReplyStale } from "./conversation"
import { ReplyFailure, type ReplyOutcome } from "./reply-client"

const reading = (kana: string): Reading => ({
  chunks: [{ t: kana, k: kana, source: "kana" }],
  kana,
})
const outcome = (ja: string, zh: string, extra: { their_zh?: string; intent?: string; heard?: { ja: string; zh: string } } = {}): ReplyOutcome => ({
  roundTripMs: 100,
  result: {
    their_zh: extra.their_zh ?? "",
    heard: extra.heard,
    reply: {
      ja,
      zh,
      intent: extra.intent,
      reading: reading(ja),
      model: "deepseek-flash",
      durationMs: 90,
    },
  },
})

const translated = (their_zh: string): ReplyOutcome => ({ roundTripMs: 80, result: { their_zh } })

function setup(requestReply: (input: ReplyInput, mode: ReplyMode) => Promise<ReplyOutcome>, switches: Partial<ConversationContext> = {}) {
  let clock = 1000
  let nextTimer = 1
  const timers = new Map<number, { run: () => void; ms: number }>()
  const sent: unknown[] = []
  const conversation = new Conversation({
    requestReply,
    readKana: async (text) => reading(`kana:${text}`),
    sendEntry: (patch) => void sent.push(patch),
    context: () => ({
      topic: "预约明天晚上 7 点 2 个人",
      keyterms: ["ヤマダ電機"],
      suggestReply: true,
      translateByModel: true,
      providerTranslates: false,
      replyPauseMs: 0,
      ...switches,
    }),
    now: () => (clock += 500),
    setTimer: (run, ms) => {
      timers.set(nextTimer, { run, ms })
      return nextTimer++
    },
    clearTimer: (handle) => void timers.delete(handle as number),
  })
  const fireTimer = () => {
    const [handle, timer] = [...timers][0]
    timers.delete(handle)
    timer.run()
  }
  const final = (id: string, text: string): ServerMessage => ({
    type: "final",
    entry: {
      id,
      speaker: "other",
      source: "stt",
      text,
      startMs: 0,
      endMs: 1,
      timing: "provider",
      reading: reading(text),
    } as TranscriptEntry,
  })
  const other = (type: "partial" | "final", speaker: "other" | "me", text: string, id = "x"): ServerMessage =>
    type === "partial" ? { type: "partial", speaker, text } : ({ type: "final", entry: { id, speaker, source: "stt", text, startMs: 0, endMs: 1, timing: "provider", reading: reading(text) } } as ServerMessage)
  return { conversation, sent, final, switches, timers, fireTimer, other }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("Conversation with 建议回复 off", () => {
  it("makes the one call in translate mode and keeps only the Chinese and its time", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final, sent } = setup(async (_input, mode) => (modes.push(mode), translated("请问几位？")), { suggestReply: false })
    conversation.handleServer(final("s1", "何名様でしょうか"))
    expect(conversation.getSnapshot().pendingMode).toEqual({ s1: "translate" })
    await settle()
    const entry = conversation.getSnapshot().entries[0]
    expect(modes).toEqual(["translate"])
    expect(entry).toMatchObject({ zh: "请问几位？", zhMs: 500 })
    expect(entry.reply).toBeUndefined()
    expect(entry.replyMs).toBeUndefined()
    expect(sent).toContainEqual({ id: "s1", zh: "请问几位？", zhMs: 500 })
    expect(currentReplyEntry(conversation.getSnapshot())).toBeUndefined()
  })

  it("makes no call for a recognised line when the recogniser already translates, but still translates a typed one", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final } = setup(async (_input, mode) => (modes.push(mode), translated("你好")), { suggestReply: false, providerTranslates: true })
    conversation.handleServer(final("s1", "もしもし"))
    await settle()
    expect(modes).toEqual([])
    expect(conversation.getSnapshot().pending).toEqual({})
    await conversation.addManual("ご予約でしょうか")
    await settle()
    expect(modes).toEqual(["translate"])
  })

  it("still makes a reply for the user's own 我想说, and an explicit 重新生成 asks for a reply", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final } = setup(async (_input, mode) => (modes.push(mode), mode === "reply" ? outcome("はい。", "好。") : translated("请问几位？")), { suggestReply: false })
    conversation.handleServer(final("s1", "何名様でしょうか"))
    await settle()
    conversation.submitIntent("好的")
    await settle()
    conversation.regenerate("s1")
    await settle()
    expect(modes).toEqual(["translate", "reply", "reply"])
    expect(conversation.getSnapshot().entries[0].reply?.ja).toBe("はい。")
  })

  it("follows the switch live: the next line is a reply again, the earlier one is untouched", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final, switches } = setup(async (_input, mode) => (modes.push(mode), mode === "reply" ? outcome("はい。", "好。", { their_zh: "二" }) : translated("一")), { suggestReply: false })
    conversation.handleServer(final("s1", "一つ目"))
    await settle()
    switches.suggestReply = true
    conversation.handleServer(final("s2", "二つ目"))
    await settle()
    expect(modes).toEqual(["translate", "reply"])
    const [first, second] = conversation.getSnapshot().entries
    expect(first.reply).toBeUndefined()
    expect(second.reply?.ja).toBe("はい。")
  })
})

describe("Conversation with a recogniser that supplies the Chinese", () => {
  const translatedUpdate = (id: string, translation: string): ServerMessage => ({ type: "entry_update", id, patch: { translation } })

  it("makes one reply call per line, passes the shown Chinese on, and does not replace it with the model's", async () => {
    const calls: ReplyInput[] = []
    const { conversation, final } = setup(async (input) => (calls.push(input), outcome("ふたりです。", "两位。", { their_zh: "模型的翻译" })), { providerTranslates: true })
    conversation.handleServer(final("s1", "何名様でしょうか"))
    conversation.handleServer(translatedUpdate("s1", "请问几位？"))
    await settle()
    expect(calls).toHaveLength(1)
    expect(calls[0].target).toMatchObject({ kind: "other", zh: undefined })
    conversation.handleServer(final("s2", "ご予約でしょうか"))
    conversation.handleServer(translatedUpdate("s2", "是预约吗？"))
    await settle()
    conversation.regenerate("s2")
    await settle()
    expect(calls.at(-1)?.target).toMatchObject({ zh: "是预约吗？" })
    const [first, second] = conversation.getSnapshot().entries
    expect(first.zh).toBeUndefined()
    expect(first.translation).toBe("请问几位？")
    expect(second.zh).toBeUndefined()
    expect(second.reply?.ja).toBe("ふたりです。")
  })

  it("keeps the model's Chinese when the recogniser sent none", async () => {
    const { conversation, final } = setup(async () => outcome("はい。", "好。", { their_zh: "模型的翻译" }), { providerTranslates: true })
    conversation.handleServer(final("s1", "もしもし"))
    await settle()
    expect(conversation.getSnapshot().entries[0].zh).toBe("模型的翻译")
  })
})

describe("Conversation topic", () => {
  it("never puts the preview words and phrases into what the reply model is given", async () => {
    // @ts-expect-error the context has no place for prep
    const withPrep: Partial<ConversationContext> = { prep: { words: [{ ja: "ヒミツノタンゴ" }], phrases: [] } }
    const calls: ReplyInput[] = []
    const { conversation, final } = setup(async (input) => (calls.push(input), outcome("はい。", "好。")), withPrep)
    conversation.handleServer(final("s1", "何名様でしょうか"))
    await settle()
    expect(calls).toHaveLength(1)
    expect(Object.keys(calls[0]).sort()).toEqual(["difficulty", "keyterms", "opening", "target", "topic", "turns"])
    expect(JSON.stringify(calls)).not.toContain("ヒミツノタンゴ")
  })

  it("uses the topic as it is when each call is made, so an edit during the call counts from the next reply", async () => {
    const topics: (string | undefined)[] = []
    const { conversation, final, switches } = setup(async (input) => (topics.push(input.topic), outcome("はい。", "好。")), { topic: "预约" })
    conversation.handleServer(final("s1", "一つ目"))
    await settle()
    switches.topic = "预约，再问有没有包间"
    conversation.handleServer(final("s2", "二つ目"))
    await settle()
    expect(topics).toEqual(["预约", "预约，再问有没有包间"])
  })
})

describe("Conversation", () => {
  it("asks the model once per final line and keeps the answer, the Chinese and the time from final to reply", async () => {
    const calls: ReplyInput[] = []
    const { conversation, final, sent } = setup(async (input) => (calls.push(input), outcome("ふたりです。", "两位。", { their_zh: "问几位" })))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    expect(Object.keys(conversation.getSnapshot().pending)).toEqual(["s1"])
    await settle()
    const entry = conversation.getSnapshot().entries[0]
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      topic: "预约明天晚上 7 点 2 个人",
      keyterms: ["ヤマダ電機"],
      turns: [],
      target: { kind: "other", text: "何名様でしょうか" },
    })
    expect(entry).toMatchObject({ zh: "问几位", replyMs: 500 })
    expect(entry.reply?.ja).toBe("ふたりです。")
    expect(sent).toContainEqual(expect.objectContaining({ id: "s1", zh: "问几位", replyMs: 500 }))
    expect(conversation.getSnapshot().pending).toEqual({})
    expect(currentReplyEntry(conversation.getSnapshot())?.id).toBe("s1")
  })

  it("stores the model's correction of a misrecognised line next to the original text and saves it", async () => {
    const heard = { ja: "明日の7時からでしたら空いております", zh: "明天 7 点的话有空位。" }
    const { conversation, final, sent } = setup(async () => outcome("はい。", "好。", { their_zh: "明天 7 点的话有空位。", heard }))
    conversation.handleServer(final("s1", "明日の1時からでしたら空いております"))
    await settle()
    const [entry] = conversation.getSnapshot().entries
    expect(entry.text).toBe("明日の1時からでしたら空いております")
    expect(entry.heard).toEqual(heard)
    expect(sent).toContainEqual(expect.objectContaining({ id: "s1", heard }))
  })

  it("sends an earlier corrected line to the next call as heard, next to its recognised text", async () => {
    const calls: ReplyInput[] = []
    const heard = { ja: "明日の7時からでしたら空いております", zh: "明天 7 点的话有空位。" }
    const { conversation, final } = setup(async (input) => (calls.push(input), calls.length === 1 ? outcome("はい。", "好。", { heard }) : outcome("ふたりです。", "两位。")))
    conversation.handleServer(final("s1", "明日の1時からでしたら空いております"))
    await settle()
    conversation.handleServer(final("s2", "何名様でしょうか"))
    await settle()
    expect(calls[1].turns[0]).toMatchObject({ speaker: "other", text: "明日の1時からでしたら空いております", heard: heard.ja })
  })

  it("has no correction on a line the model left alone", async () => {
    const { conversation, final, sent } = setup(async () => outcome("はい。", "好。", { their_zh: "问几位" }))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    await settle()
    expect(conversation.getSnapshot().entries[0].heard).toBeUndefined()
    expect(sent.every((patch) => !("heard" in (patch as object)))).toBe(true)
  })

  it("the manual input works like a final from speech recognition, marked manual, with no key anywhere", async () => {
    const { conversation, sent } = setup(async () => outcome("はい、そうです。", "是的。", { their_zh: "问是不是预约" }))
    await conversation.addManual("ご予約でしょうか")
    await settle()
    const [entry] = conversation.getSnapshot().entries
    expect(entry).toMatchObject({
      id: "m1",
      source: "manual",
      speaker: "other",
      text: "ご予約でしょうか",
      zh: "问是不是预约",
    })
    expect(entry.reading?.kana).toBe("kana:ご予約でしょうか")
    expect(entry.reply?.reading.kana).toBe("はい、そうです。")
    expect(sent[0]).toMatchObject({
      id: "m1",
      source: "manual",
      text: "ご予約でしょうか",
    })
  })

  it("passes the earlier turns, with the replies suggested, to later calls", async () => {
    const calls: ReplyInput[] = []
    const { conversation, final } = setup(async (input) => (calls.push(input), outcome("はい。", "好。")))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    await settle()
    conversation.handleServer(final("s2", "お名前をお願いします"))
    await settle()
    expect(calls[1].turns).toEqual([{ speaker: "other", text: "何名様でしょうか", replyJa: "はい。" }])
    expect(calls[1].target).toEqual({
      kind: "other",
      text: "お名前をお願いします",
    })
  })

  it("turns the user's terse Chinese into one call and shows the understood intent; the turn is saved as the user's", async () => {
    const calls: ReplyInput[] = []
    const { conversation, final, sent } = setup(
      async (input) => (
        calls.push(input),
        outcome("じゅっぷん おくれます。", "我会晚 10 分钟。", {
          intent: "理解为：告诉对方我会晚 10 分钟",
        })
      ),
    )
    conversation.handleServer(final("s1", "何時にお越しですか"))
    await settle()
    conversation.submitIntent("晚10分")
    await settle()
    expect(calls[1].target).toEqual({ kind: "intent", text: "晚10分" })
    expect(calls[1].turns).toHaveLength(1)
    const mine = conversation.getSnapshot().entries.find((entry) => entry.speaker === "me")!
    expect(mine).toMatchObject({
      source: "typed",
      kind: "intent",
      text: "晚10分",
    })
    expect(mine.reply?.intent).toBe("理解为：告诉对方我会晚 10 分钟")
    expect(sent).toContainEqual(expect.objectContaining({ speaker: "me", kind: "intent", text: "晚10分" }))
    expect(currentReplyEntry(conversation.getSnapshot())?.id).toBe(mine.id)
  })

  it("sends the prepared opening with the reply request until the user has said something", async () => {
    const requestReply = vi.fn(async (_input: ReplyInput, _mode: ReplyMode) => outcome("はい。", "好。"))
    const { conversation, final } = setup(requestReply, { opening: "〇〇といいます。" })
    conversation.handleServer(final("s1", "愛育病院です"))
    await settle()
    expect(requestReply.mock.calls[0][0].opening).toBe("〇〇といいます。")
    conversation.submitIntent("包间?")
    await settle()
    conversation.handleServer(final("s2", "はい"))
    await settle()
    expect(requestReply.mock.calls.at(-1)![0].opening).toBeUndefined()
  })

  it("when the OS model is off (503 disabled) says so once, makes no more calls, and everything else keeps working", async () => {
    const requestReply = vi.fn(async () => {
      throw new ReplyFailure("disabled", "大模型未开启（OS 设置）")
    })
    const { conversation, final } = setup(requestReply)
    conversation.handleServer(final("s1", "何名様でしょうか"))
    await settle()
    expect(conversation.getSnapshot().blocked).toEqual({
      code: "disabled",
      message: "大模型未开启（OS 设置）",
    })
    conversation.handleServer(final("s2", "お名前をお願いします"))
    await conversation.addManual("電話番号は？")
    await settle()
    expect(requestReply).toHaveBeenCalledTimes(1)
    expect(conversation.getSnapshot().entries.map((entry) => entry.id)).toEqual(["s1", "s2", "m1"])
    expect(conversation.getSnapshot().entries.every((entry) => entry.replyError === undefined)).toBe(true)
  })

  it("trying again (重新生成) lifts the block and calls once more", async () => {
    let fail = true
    const requestReply = vi.fn(async () => {
      if (fail) throw new ReplyFailure("disabled", "大模型未开启（OS 设置）")
      return outcome("はい。", "好。")
    })
    const { conversation, final } = setup(requestReply)
    conversation.handleServer(final("s1", "どうぞ"))
    await settle()
    fail = false
    conversation.regenerate("s1")
    await settle()
    expect(conversation.getSnapshot().blocked).toBeUndefined()
    expect(conversation.getSnapshot().entries[0].reply?.ja).toBe("はい。")
  })

  it.each([
    ["busy", "DeepSeek 429（请求太快，被限流）：slow"],
    ["timeout", "DeepSeek 超时没有回答"],
    ["bad_output", "模型返回的不是 JSON：xx"],
    ["failed", "连不上 DeepSeek：ECONNREFUSED"],
  ])("shows a %s failure verbatim on the line and keeps asking for later lines", async (code, message) => {
    const requestReply = vi.fn(async () => {
      if (requestReply.mock.calls.length === 1) throw new ReplyFailure(code, message)
      return outcome("はい。", "好。")
    })
    const { conversation, final } = setup(requestReply)
    conversation.handleServer(final("s1", "一つ目"))
    await settle()
    expect(conversation.getSnapshot().entries[0].replyError).toBe(message)
    expect(conversation.getSnapshot().blocked).toBeUndefined()
    conversation.handleServer(final("s2", "二つ目"))
    await settle()
    expect(conversation.getSnapshot().entries[1].reply?.ja).toBe("はい。")
  })

  it("not configured is one notice, like the model being off", async () => {
    const { conversation, final } = setup(async () => {
      throw new ReplyFailure("not_configured", "DeepSeek 未配置：在 .env.local 里填 DEEPSEEK_API_KEY")
    })
    conversation.handleServer(final("s1", "どうぞ"))
    await settle()
    expect(conversation.getSnapshot().blocked?.message).toContain("DEEPSEEK_API_KEY")
  })

  it("shows the recogniser's state and its errors, and takes late timing and the provider's translation", () => {
    const { conversation, final } = setup(async () => outcome("はい。", "好。"))
    conversation.handleServer({
      type: "stt_status",
      state: "unconfigured",
      provider: "soniox",
      message: "未配置：在 .env.local 里填 SONIOX_API_KEY",
    })
    expect(conversation.getSnapshot().stt).toMatchObject({
      state: "unconfigured",
      provider: "soniox",
    })
    conversation.handleServer({
      type: "stt_error",
      message: "Soniox 429 rate_limit：Too many",
      fatal: false,
    })
    expect(conversation.getSnapshot().stt.error).toBe("Soniox 429 rate_limit：Too many")
    conversation.handleServer({
      type: "stt_status",
      state: "live",
      provider: "soniox",
    })
    expect(conversation.getSnapshot().stt.error).toBeUndefined()
    conversation.handleServer({ type: "partial", text: "予約" })
    expect(conversation.getSnapshot().partial).toBe("予約")
    conversation.handleServer(final("s1", "予約金は不要です"))
    expect(conversation.getSnapshot().partial).toBe("")
    conversation.handleServer({
      type: "entry_update",
      id: "s1",
      patch: { translation: "不需要预约金" },
    })
    expect(conversation.getSnapshot().entries[0].translation).toBe("不需要预约金")
  })

  it("never has more than two calls at once", async () => {
    let running = 0
    let peak = 0
    const { conversation, final } = setup(async () => {
      peak = Math.max(peak, ++running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running--
      return outcome("はい。", "好。")
    })
    for (const id of ["s1", "s2", "s3", "s4"]) conversation.handleServer(final(id, id))
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(peak).toBe(2)
    expect(conversation.getSnapshot().entries.every((entry) => entry.reply)).toBe(true)
  })
})

describe("Conversation with the model's translation off", () => {
  it("asks only for the reply, without their_zh, when the recogniser gives no Chinese either", async () => {
    const calls: { input: ReplyInput; mode: ReplyMode }[] = []
    const { conversation, final } = setup(async (input, mode) => (calls.push({ input, mode }), outcome("はい。", "好。")), { translateByModel: false })
    conversation.handleServer(final("s1", "何名様でしょうか"))
    expect(conversation.getSnapshot().translating).toEqual({ s1: false })
    await settle()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ mode: "reply", input: { target: { kind: "other", skipZh: true } } })
    expect(conversation.getSnapshot().entries[0].zh).toBeUndefined()
  })

  it("makes no call at all with suggestions off too, yet 为最新一句生成 still replies", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final } = setup(async (_input, mode) => (modes.push(mode), outcome("はい。", "好。")), { translateByModel: false, suggestReply: false })
    conversation.handleServer(final("s1", "何名様でしょうか"))
    await settle()
    expect(modes).toEqual([])
    conversation.regenerate("s1")
    await settle()
    expect(modes).toEqual(["reply"])
  })

  it("still asks the model for the Chinese when it is on and the recogniser has none", async () => {
    const calls: ReplyInput[] = []
    const { conversation, final } = setup(async (input) => (calls.push(input), outcome("はい。", "好。", { their_zh: "请问几位？" })))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    expect(conversation.getSnapshot().translating).toEqual({ s1: true })
    await settle()
    expect(calls[0].target).toMatchObject({ kind: "other", skipZh: undefined })
    expect(conversation.getSnapshot().entries[0].zh).toBe("请问几位？")
  })
})

describe("Conversation with the user's own microphone", () => {
  const mine = (id: string, text: string): ServerMessage => ({
    type: "final",
    entry: { id, speaker: "me", source: "stt", text, startMs: 0, endMs: 1, timing: "provider" } as TranscriptEntry,
  })

  it("keeps the two live partials apart, and a final clears only its own speaker's", () => {
    const { conversation, final } = setup(async () => outcome("はい。", "好。"))
    conversation.handleServer({ type: "partial", text: "何名" })
    conversation.handleServer({ type: "partial", speaker: "me", text: "はい" })
    expect(conversation.getSnapshot()).toMatchObject({ partial: "何名", partialMe: "はい" })
    conversation.handleServer(mine("me1", "はい、お願いします"))
    expect(conversation.getSnapshot()).toMatchObject({ partial: "何名", partialMe: "" })
    conversation.handleServer(final("s1", "何名様でしょうか"))
    expect(conversation.getSnapshot().partial).toBe("")
  })

  it("keeps each channel's status and error to itself", () => {
    const { conversation } = setup(async () => outcome("はい。", "好。"))
    conversation.handleServer({ type: "stt_status", provider: "soniox", state: "live" })
    conversation.handleServer({ type: "stt_status", speaker: "me", provider: "soniox", state: "reconnecting", reconnects: 2 })
    conversation.handleServer({ type: "stt_error", speaker: "me", message: "boom", fatal: false })
    const snapshot = conversation.getSnapshot()
    expect(snapshot.stt).toMatchObject({ state: "live", error: undefined })
    expect(snapshot.sttMe).toMatchObject({ state: "reconnecting", reconnects: 2, error: "boom" })
  })

  it("makes no model call for what the user said", async () => {
    const calls: ReplyMode[] = []
    const { conversation } = setup(async (_input, mode) => (calls.push(mode), outcome("はい。", "好。")))
    conversation.handleServer(mine("me1", "はい、お願いします"))
    await settle()
    expect(calls).toEqual([])
    expect(conversation.getSnapshot().entries).toHaveLength(1)
    expect(conversation.getSnapshot().pending).toEqual({})
  })

  it("flags what the user said as spoken in the turns of the next call", async () => {
    const calls: ReplyInput[] = []
    const { conversation, final } = setup(async (input) => (calls.push(input), outcome("はい。", "好。")))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    await settle()
    conversation.handleServer(mine("me1", "二人です"))
    conversation.submitIntent("晚十分钟")
    await settle()
    conversation.handleServer(final("s2", "お名前をお願いします"))
    await settle()
    const last = calls.at(-1)!
    expect(last.turns).toEqual([
      { speaker: "other", text: "何名様でしょうか", replyJa: "はい。" },
      { speaker: "me", text: "二人です", spoken: true },
      { speaker: "me", text: "晚十分钟", replyJa: "はい。" },
    ])
  })

  it("calls a reply stale once the user has spoken after it", async () => {
    const { conversation, final } = setup(async () => outcome("はい。", "好。"))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    await settle()
    const first = () => conversation.getSnapshot().entries[0]
    expect(isReplyStale(conversation.getSnapshot(), first())).toBe(false)
    conversation.handleServer(mine("me1", "二人です"))
    expect(isReplyStale(conversation.getSnapshot(), first())).toBe(true)
    conversation.handleServer(final("s2", "お名前をお願いします"))
    await settle()
    expect(isReplyStale(conversation.getSnapshot(), conversation.getSnapshot().entries[2])).toBe(false)
  })
})

describe("Conversation waiting for the other party to pause", () => {
  const pause = { replyPauseMs: 1500 }
  const partial = (speaker: "other" | "me", text: string): ServerMessage => ({ type: "partial", speaker, text })

  it("asks for one reply for the last of several quick finals and passes the earlier ones along", async () => {
    const calls: { input: ReplyInput; mode: ReplyMode }[] = []
    const { conversation, final, timers, fireTimer } = setup(async (input, mode) => (calls.push({ input, mode }), mode === "reply" ? outcome("はい。", "好。", { their_zh: "二" }) : translated("一")), pause)
    conversation.handleServer(final("s1", "いらっしゃいませ"))
    expect(conversation.getSnapshot().awaitingPauseFor).toBe("s1")
    expect(timers.size).toBe(1)
    expect([...timers.values()][0].ms).toBe(1500)
    expect(conversation.getSnapshot().pending).toEqual({})
    conversation.handleServer(final("s2", "何名様でしょうか"))
    expect(conversation.getSnapshot().awaitingPauseFor).toBe("s2")
    expect(timers.size).toBe(1)
    fireTimer()
    expect(conversation.getSnapshot().awaitingPauseFor).toBeUndefined()
    await settle()
    const replies = calls.filter((call) => call.mode === "reply")
    expect(replies).toHaveLength(1)
    expect(replies[0].input.target).toMatchObject({ kind: "other", text: "何名様でしょうか", earlier: ["いらっしゃいませ"] })
    expect(conversation.getSnapshot().entries[1].reply?.ja).toBe("はい。")
    expect(conversation.getSnapshot().entries[0].reply).toBeUndefined()
  })

  it("sends no earlier lines when there is only one", async () => {
    const calls: ReplyInput[] = []
    const { conversation, final, fireTimer } = setup(async (input) => (calls.push(input), outcome("はい。", "好。")), pause)
    conversation.handleServer(final("s1", "何名様でしょうか"))
    fireTimer()
    await settle()
    expect(calls[0].target).toMatchObject({ earlier: undefined })
  })

  it("starts counting again for every partial of the other party, but not for an empty one", () => {
    const { conversation, final, timers } = setup(async () => outcome("はい。", "好。"), pause)
    conversation.handleServer(final("s1", "いらっしゃいませ"))
    const [first] = [...timers.keys()]
    conversation.handleServer(partial("other", "なんめい"))
    const [second] = [...timers.keys()]
    expect(timers.size).toBe(1)
    expect(second).not.toBe(first)
    conversation.handleServer(partial("other", ""))
    expect([...timers.keys()]).toEqual([second])
  })

  it("starts no timer for a partial when nothing is waiting", () => {
    const { conversation, timers } = setup(async () => outcome("はい。", "好。"), pause)
    conversation.handleServer(partial("other", "もしもし"))
    expect(timers.size).toBe(0)
  })

  it("reads the pause when the timer starts", () => {
    const { conversation, final, timers, switches } = setup(async () => outcome("はい。", "好。"), pause)
    conversation.handleServer(final("s1", "一つ目"))
    switches.replyPauseMs = 3000
    conversation.handleServer(partial("other", "ふたつ"))
    expect([...timers.values()].map((timer) => timer.ms)).toEqual([3000])
  })

  it("drops the wait when the user speaks, and still gives the line its Chinese", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final, timers, other } = setup(async (_input, mode) => (modes.push(mode), translated("请问几位？")), pause)
    conversation.handleServer(final("s1", "何名様でしょうか"))
    conversation.handleServer(partial("me", ""))
    expect(timers.size).toBe(1)
    conversation.handleServer(partial("me", "ふたり"))
    expect(timers.size).toBe(0)
    expect(conversation.getSnapshot().awaitingPauseFor).toBeUndefined()
    await settle()
    expect(modes).toEqual(["translate"])

    conversation.handleServer(final("s2", "ご予約でしょうか"))
    conversation.handleServer(other("final", "me", "はい", "me1"))
    expect(timers.size).toBe(0)
    await settle()
    expect(modes).toEqual(["translate", "translate"])
  })

  it("translates a superseded line at once when the model is responsible for the Chinese", async () => {
    const calls: { mode: ReplyMode; text: string }[] = []
    const { conversation, final, fireTimer } = setup(async (input, mode) => (calls.push({ mode, text: input.target.text }), mode === "reply" ? outcome("はい。", "好。", { their_zh: "二" }) : translated("一")), pause)
    conversation.handleServer(final("s1", "いらっしゃいませ"))
    await settle()
    expect(calls).toEqual([])
    conversation.handleServer(final("s2", "何名様でしょうか"))
    expect(conversation.getSnapshot().pendingMode).toEqual({ s1: "translate" })
    await settle()
    expect(conversation.getSnapshot().entries[0].zh).toBe("一")
    fireTimer()
    await settle()
    expect(calls.map((call) => `${call.mode}:${call.text}`)).toEqual(["translate:いらっしゃいませ", "reply:何名様でしょうか"])
    expect(conversation.getSnapshot().entries[1].zh).toBe("二")
  })

  it("does not translate a superseded line the recogniser translates itself", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final, fireTimer } = setup(async (_input, mode) => (modes.push(mode), outcome("はい。", "好。")), { ...pause, providerTranslates: true })
    conversation.handleServer(final("s1", "いらっしゃいませ"))
    conversation.handleServer({ type: "entry_update", id: "s1", patch: { translation: "欢迎光临" } })
    conversation.handleServer(final("s2", "何名様でしょうか"))
    fireTimer()
    await settle()
    expect(modes).toEqual(["reply"])
  })

  it("does not translate a superseded line that already has the recogniser's Chinese", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final, fireTimer } = setup(async (_input, mode) => (modes.push(mode), outcome("はい。", "好。")), { ...pause, translateByModel: true })
    conversation.handleServer(final("s1", "いらっしゃいませ"))
    conversation.handleServer({ type: "entry_update", id: "s1", patch: { translation: "欢迎光临" } })
    conversation.handleServer(final("s2", "何名様でしょうか"))
    fireTimer()
    await settle()
    expect(modes).toEqual(["reply"])
  })

  it("keeps translate mode immediate for every line", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final, timers } = setup(async (_input, mode) => (modes.push(mode), translated("你好")), { ...pause, suggestReply: false })
    conversation.handleServer(final("s1", "一つ目"))
    conversation.handleServer(final("s2", "二つ目"))
    expect(timers.size).toBe(0)
    expect(conversation.getSnapshot().pendingMode).toEqual({ s1: "translate", s2: "translate" })
    await settle()
    expect(modes).toEqual(["translate", "translate"])
  })

  it("keeps typed lines, 我想说 and 重新生成 immediate", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final, timers } = setup(async (_input, mode) => (modes.push(mode), outcome("はい。", "好。")), pause)
    await conversation.addManual("ご予約でしょうか")
    await settle()
    expect(modes).toEqual(["reply"])
    conversation.submitIntent("两位")
    await settle()
    conversation.handleServer(final("s1", "一つ目"))
    conversation.regenerate("s1")
    await settle()
    expect(modes).toEqual(["reply", "reply", "reply"])
    expect(timers.size).toBe(1)
  })

  it("forgets the wait on reset", () => {
    const { conversation, final, timers } = setup(async () => outcome("はい。", "好。"), pause)
    conversation.handleServer(final("s1", "一つ目"))
    conversation.reset()
    expect(timers.size).toBe(0)
    expect(conversation.getSnapshot().awaitingPauseFor).toBeUndefined()
  })
})

describe("Conversation with the microphone recognised one utterance at a time", () => {
  const pending = (id: string, startMs: number): ServerMessage => ({ type: "utterance_pending", id, startMs })
  const spoken = (id: string, text: string, startMs: number): ServerMessage => ({
    type: "final",
    entry: { id, speaker: "me", source: "stt", text, startMs, endMs: startMs + 800, timing: "estimated", reading: reading(text) } as TranscriptEntry,
  })
  const otherAt = (id: string, text: string, startMs: number): ServerMessage => ({
    type: "final",
    entry: { id, speaker: "other", source: "stt", text, startMs, endMs: startMs + 1000, timing: "provider", reading: reading(text) } as TranscriptEntry,
  })
  const ids = (conversation: Conversation) => conversation.getSnapshot().entries.map((entry) => entry.id)
  const quiet = { replyPauseMs: 1500 }

  it("shows a placeholder for the utterance at once, and replaces it in place with the result", () => {
    const { conversation } = setup(async () => outcome("はい。", "好。"), quiet)
    conversation.handleServer(pending("me-u1", 3000))
    expect(conversation.getSnapshot().entries).toMatchObject([{ id: "me-u1", speaker: "me", text: "", startMs: 3000 }])
    expect(conversation.getSnapshot().recognizing).toEqual({ "me-u1": {} })

    conversation.handleServer(spoken("me-u1", "二人です", 3000))
    expect(conversation.getSnapshot().entries).toMatchObject([{ id: "me-u1", text: "二人です" }])
    expect(conversation.getSnapshot().recognizing).toEqual({})
  })

  it("puts the placeholder where the speech began, even though lines with later starts have already arrived", () => {
    const { conversation } = setup(async () => outcome("はい。", "好。"), quiet)
    conversation.handleServer(pending("me-u1", 1000))
    conversation.handleServer(otherAt("s2", "何名様でしょうか", 9000))
    conversation.handleServer(pending("me-u2", 6000))
    expect(ids(conversation)).toEqual(["me-u1", "me-u2", "s2"])
  })

  it("keeps a line of the other party that began earlier before a later placeholder, whatever order they arrive in", () => {
    const { conversation } = setup(async () => outcome("はい。", "好。"), quiet)
    conversation.handleServer(pending("me-u1", 3000))
    conversation.handleServer(otherAt("s1", "いらっしゃいませ", 0))
    expect(ids(conversation)).toEqual(["s1", "me-u1"])
    conversation.handleServer(spoken("me-u1", "こんにちは", 3000))
    expect(ids(conversation)).toEqual(["s1", "me-u1"])
  })

  it("keeps the slot when a result arrives after later utterances were announced", () => {
    const { conversation } = setup(async () => outcome("はい。", "好。"), quiet)
    conversation.handleServer(pending("me-u1", 1000))
    conversation.handleServer(pending("me-u2", 5000))
    conversation.handleServer(spoken("me-u2", "二つ目", 5000))
    conversation.handleServer(spoken("me-u1", "一つ目", 1000))
    expect(conversation.getSnapshot().entries.map((entry) => entry.text)).toEqual(["一つ目", "二つ目"])
  })

  it("removes the placeholder when nothing was recognised", () => {
    const { conversation } = setup(async () => outcome("はい。", "好。"), quiet)
    conversation.handleServer(pending("me-u1", 1000))
    conversation.handleServer({ type: "utterance_discard", id: "me-u1" })
    expect(conversation.getSnapshot().entries).toEqual([])
    expect(conversation.getSnapshot().recognizing).toEqual({})
  })

  it("keeps the placeholder with the error when recognition failed", () => {
    const { conversation } = setup(async () => outcome("はい。", "好。"), quiet)
    conversation.handleServer(pending("me-u1", 1000))
    conversation.handleServer({ type: "utterance_error", id: "me-u1", message: "Soniox 请求超时" })
    expect(ids(conversation)).toEqual(["me-u1"])
    expect(conversation.getSnapshot().recognizing).toEqual({ "me-u1": { error: "Soniox 请求超时" } })
  })

  it("ignores a discard or an error for a line that is not waiting", () => {
    const { conversation, final } = setup(async () => outcome("はい。", "好。"), quiet)
    conversation.handleServer(final("s1", "もしもし"))
    conversation.handleServer({ type: "utterance_discard", id: "s1" })
    conversation.handleServer({ type: "utterance_error", id: "s1", message: "x" })
    expect(ids(conversation)).toEqual(["s1"])
  })

  it("cancels the reply being waited for as soon as the user starts speaking, and still translates that line", async () => {
    const modes: ReplyMode[] = []
    const { conversation, final, timers } = setup(async (_input, mode) => (modes.push(mode), translated("请问几位？")), quiet)
    conversation.handleServer(final("s1", "何名様でしょうか"))
    expect(timers.size).toBe(1)
    conversation.handleServer(pending("me-u1", 4000))
    expect(timers.size).toBe(0)
    expect(conversation.getSnapshot().awaitingPauseFor).toBeUndefined()
    await settle()
    expect(modes).toEqual(["translate"])
  })

  it("does not cancel a wait started after the utterance began when its result comes in late", () => {
    const { conversation, final, timers } = setup(async () => outcome("はい。", "好。"), quiet)
    conversation.handleServer(pending("me-u1", 100))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    expect(timers.size).toBe(1)
    conversation.handleServer(spoken("me-u1", "はい", 100))
    expect(timers.size).toBe(1)
  })

  it("leaves a line that is still being recognised out of the history sent to the model", async () => {
    const calls: ReplyInput[] = []
    const { conversation, final } = setup(async (input) => (calls.push(input), outcome("はい。", "好。")))
    conversation.handleServer(pending("me-u1", 0))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    await settle()
    expect(calls[0].turns).toEqual([])
  })

  it("counts a recognised utterance as the user having spoken, so the reply suggested before it is stale", () => {
    const { conversation, final } = setup(async () => outcome("はい。", "好。"))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    conversation.handleServer(pending("me-u1", 5000))
    conversation.handleServer(spoken("me-u1", "二人です", 5000))
    const snapshot = conversation.getSnapshot()
    expect(isReplyStale(snapshot, snapshot.entries[0])).toBe(true)
  })

  it("keeps arrival order without any utterance mode, whatever the start times say", () => {
    const { conversation } = setup(async () => outcome("はい。", "好。"))
    conversation.handleServer(otherAt("s1", "二つ目", 9000))
    conversation.handleServer(otherAt("s2", "一つ目", 1000))
    expect(ids(conversation)).toEqual(["s1", "s2"])
  })

  it("forgets the placeholders on reset", () => {
    const { conversation } = setup(async () => outcome("はい。", "好。"))
    conversation.handleServer(pending("me-u1", 1000))
    conversation.reset()
    expect(conversation.getSnapshot().recognizing).toEqual({})
    expect(conversation.getSnapshot().entries).toEqual([])
  })
})

describe("Conversation starting over", () => {
  it("empties the lines and the reply state, and counts the fresh start", async () => {
    const { conversation, final } = setup(async () => outcome("はい。", "好。"))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    await settle()
    conversation.submitIntent("两位")
    const before = conversation.getSnapshot().epoch
    conversation.reset()
    const snapshot = conversation.getSnapshot()
    expect(snapshot.entries).toEqual([])
    expect(snapshot.pending).toEqual({})
    expect(snapshot.pendingMode).toEqual({})
    expect(snapshot.partial).toBe("")
    expect(currentReplyEntry(snapshot)).toBeUndefined()
    expect(snapshot.epoch).toBe(before + 1)
  })

  it("drops an answer still on its way, so it neither shows nor is sent to the recording", async () => {
    let answer!: (value: ReplyOutcome) => void
    const { conversation, final, sent } = setup(() => new Promise<ReplyOutcome>((resolve) => (answer = resolve)))
    conversation.handleServer(final("s1", "何名様でしょうか"))
    conversation.reset()
    answer(outcome("はい。", "好。"))
    await settle()
    expect(conversation.getSnapshot().entries).toEqual([])
    expect(conversation.getSnapshot().pending).toEqual({})
    expect(sent).toEqual([])
  })

  it("does not let an old answer land on a new line that reuses its id", async () => {
    const answers: Array<(value: ReplyOutcome) => void> = []
    const { conversation, sent } = setup(() => new Promise<ReplyOutcome>((resolve) => answers.push(resolve)))
    await conversation.addManual("一つ目")
    conversation.reset()
    await conversation.addManual("二つ目")
    await settle()
    answers[0](outcome("古い。", "旧"))
    await settle()
    const [entry] = conversation.getSnapshot().entries
    expect(entry.text).toBe("二つ目")
    expect(entry.reply).toBeUndefined()
    expect(conversation.getSnapshot().pending).toHaveProperty(entry.id)
    expect(sent.some((patch) => (patch as { reply?: unknown }).reply)).toBe(false)
  })

  it("treats the next line as the first of a new call: the opening goes along again", async () => {
    const inputs: ReplyInput[] = []
    const { conversation, final } = setup(async (input) => (inputs.push(input), outcome("はい。", "好。")), { opening: "お世話になっております。" })
    conversation.handleServer(final("s1", "もしもし"))
    await settle()
    conversation.submitIntent("好的")
    await settle()
    conversation.reset()
    conversation.handleServer(final("s2", "もしもし"))
    await settle()
    expect(inputs.at(-1)).toMatchObject({ opening: "お世話になっております。", turns: [] })
  })
})

describe("Conversation with the other party recognised one utterance at a time", () => {
  const pending = (id: string, startMs: number): ServerMessage => ({ type: "utterance_pending", id, startMs, speaker: "other" })

  it("shows the placeholder as theirs and asks for the reply once the final has replaced it and they stay quiet", async () => {
    const requestReply = vi.fn(async () => new Promise<ReplyOutcome>(() => {}))
    const { conversation, final, timers, fireTimer } = setup(requestReply, { replyPauseMs: 1500 })
    conversation.handleServer(pending("s-u1", 100))
    expect(conversation.getSnapshot().entries).toMatchObject([{ id: "s-u1", speaker: "other", text: "" }])
    conversation.handleServer(final("s-u1", "ご予約ですか"))
    expect(conversation.getSnapshot().recognizing).toEqual({})
    expect(conversation.getSnapshot().awaitingPauseFor).toBe("s-u1")
    fireTimer()
    expect(requestReply).toHaveBeenCalledTimes(1)
    expect(timers.size).toBe(0)
  })

  it("does not count the pause while their next sentence is being recognised, and resumes when it turns out empty", () => {
    const { conversation, final, timers } = setup(vi.fn(), { replyPauseMs: 1500 })
    conversation.handleServer(pending("s-u1", 100))
    conversation.handleServer(pending("s-u2", 2000))
    conversation.handleServer(final("s-u1", "ご予約ですか"))
    expect(timers.size).toBe(0)
    conversation.handleServer({ type: "utterance_discard", id: "s-u2" })
    expect(timers.size).toBe(1)
  })
})

describe("translation on this machine", () => {
  const heard = (id: string): ServerMessage => ({ type: "final", entry: { id, speaker: "other", source: "stt", text: `文${id}`, startMs: 0, endMs: 1, timing: "estimated" } })
  const setupLocal = (translateLocal: (text: string, onText: (zh: string) => void) => Promise<string>, switches: Partial<ConversationContext> = {}) => {
    const requests = vi.fn(async (_input: ReplyInput, _mode: ReplyMode) => outcome("はい", "好的", { their_zh: "云端译文" }))
    const sent: unknown[] = []
    const reset = vi.fn()
    const conversation = new Conversation({
      requestReply: requests,
      readKana: async () => undefined,
      sendEntry: (patch) => void sent.push(patch),
      context: () => ({ topic: "予約", keyterms: [], suggestReply: false, translateByModel: true, providerTranslates: false, replyPauseMs: 0, localTranslation: true, ...switches }),
      translateLocal: (sentence, onText) => translateLocal(sentence.text, onText),
      resetLocal: reset,
    })
    return { conversation, requests, sent, reset }
  }

  it("shows the Chinese as it grows, without asking any cloud model", async () => {
    let grow!: (zh: string) => void
    let finish!: (zh: string) => void
    const { conversation, requests, sent } = setupLocal((_text, onText) => {
      grow = onText
      return new Promise((resolve) => (finish = resolve))
    })
    conversation.handleServer(heard("1"))
    grow("本地")
    expect(conversation.getSnapshot().entries[0].zh).toBe("本地")
    expect(conversation.getSnapshot().localPending["1"]).toBe(true)
    finish("本地译文")
    await vi.waitFor(() => expect(sent).toContainEqual(expect.objectContaining({ id: "1", zh: "本地译文" })))
    expect(requests).not.toHaveBeenCalled()
  })

  it("keeps the Japanese and shows the error when it fails, still asking no cloud model", async () => {
    const { conversation, requests } = setupLocal(async () => {
      throw new Error("本地翻译进程退出")
    })
    conversation.handleServer(heard("1"))
    await vi.waitFor(() => expect(conversation.getSnapshot().entries[0].zhError).toBe("本地翻译进程退出"))
    expect(conversation.getSnapshot().entries[0]).toMatchObject({ text: "文1" })
    expect(conversation.getSnapshot().entries[0].zh).toBeUndefined()
    expect(requests).not.toHaveBeenCalled()
  })

  it("asks the reply model for a reply only, and ignores any Chinese it sends", async () => {
    const { conversation, requests } = setupLocal(async () => "本地译文", { suggestReply: true })
    conversation.handleServer(heard("1"))
    await vi.waitFor(() => expect(conversation.getSnapshot().entries[0].reply).toBeDefined())
    expect(requests.mock.calls[0][0].target).toMatchObject({ skipZh: true })
    expect(conversation.getSnapshot().entries[0].zh).toBe("本地译文")
  })

  it("starting over drops what is still being translated", async () => {
    let finish!: (zh: string) => void
    const { conversation, sent, reset } = setupLocal(() => new Promise((resolve) => (finish = resolve)))
    conversation.handleServer(heard("1"))
    conversation.reset()
    finish("迟到")
    await Promise.resolve()
    expect(reset).toHaveBeenCalled()
    expect(conversation.getSnapshot().entries).toEqual([])
    expect(sent).toEqual([])
  })
})

describe("lines said for the user (代我说日语)", () => {
  function build() {
    const sent: unknown[] = []
    const heardChinese: string[] = []
    const inputs: ReplyInput[] = []
    const conversation = new Conversation({
      requestReply: async (input) => (inputs.push(input), outcome("はい。", "好。")),
      readKana: async (text) => reading(text),
      sendEntry: (patch) => void sent.push(patch),
      context: () => ({ topic: "预约", keyterms: [], suggestReply: true, translateByModel: true, providerTranslates: false, replyPauseMs: 0 }),
      onChineseLine: (text) => void heardChinese.push(text),
    })
    const finalMine = (id: string, text: string, lang?: "zh"): ServerMessage => ({ type: "final", entry: { id, speaker: "me", source: "stt", text, lang, startMs: 0, endMs: 1, timing: "provider" } })
    return { conversation, sent, heardChinese, inputs, finalMine }
  }

  it("joins the conversation as the user's turn, is saved with the recording, and is updated when it is said", () => {
    const { conversation, sent } = build()
    conversation.recordSpeakLine({ id: "sp1", ja: "ふたりです。", reading: reading("ふたりです。"), zh: "两位。", fromZh: "两个人", said: false })
    conversation.recordSpeakLine({ id: "sp1", ja: "ふたりです。", reading: reading("ふたりです。"), zh: "两位。", fromZh: "两个人", said: true })
    const entries = conversation.getSnapshot().entries
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: "sp1", speaker: "me", kind: "speak", text: "ふたりです。", fromZh: "两个人", said: true })
    expect(sent).toHaveLength(2)
    expect(sent[1]).toMatchObject({ id: "sp1", kind: "speak", said: true })
  })

  it("is changed in place, not repeated, when the Chinese is corrected and the line translated again", () => {
    const { conversation, sent } = build()
    conversation.recordSpeakLine({ id: "sp1", ja: "ふたりです。", zh: "两位。", fromZh: "两个人", said: true, engine: "deepseek" })
    conversation.recordSpeakLine({ id: "sp1", ja: "さんにんです。", zh: "三位。", fromZh: "三个人", said: false, engine: "plamo" })
    const entries = conversation.getSnapshot().entries
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: "sp1", text: "さんにんです。", zh: "三位。", fromZh: "三个人", said: false, engine: "plamo" })
    expect(sent.at(-1)).toMatchObject({ id: "sp1", kind: "speak", text: "さんにんです。", fromZh: "三个人", said: false, engine: "plamo" })
  })

  it("is part of what the suggested reply sees only once it was really said", async () => {
    const { conversation, inputs } = build()
    conversation.recordSpeakLine({ id: "sp1", ja: "ふたりです。", zh: "两位。", fromZh: "两个人", said: true })
    conversation.recordSpeakLine({ id: "sp2", ja: "まだです。", zh: "还没有。", fromZh: "还没", said: false })
    conversation.handleServer({ type: "final", entry: { id: "s1", speaker: "other", source: "stt", text: "ありがとうございます", startMs: 0, endMs: 1, timing: "provider" } })
    await vi.waitFor(() => expect(inputs).toHaveLength(1))
    expect(inputs[0].turns.filter((turn) => turn.spoken).map((turn) => turn.text)).toEqual(["ふたりです。"])
    expect(conversation.turnsForSpeak("sp2").map((turn) => turn.text)).toEqual(["ふたりです。", "ありがとうございます"])
  })

  it("hands a Chinese line from the microphone to the flow, and keeps it out of the model's turns", () => {
    const { conversation, heardChinese, finalMine } = build()
    conversation.handleServer(finalMine("me1", "我想订位", "zh"))
    conversation.handleServer(finalMine("me2", "もしもし"))
    expect(heardChinese).toEqual(["我想订位"])
    expect(conversation.turnsForSpeak().map((turn) => turn.text)).toEqual(["もしもし"])
  })

  it("makes the reply that was suggested before it stale, once it is said", () => {
    const { conversation } = build()
    conversation.handleServer({ type: "final", entry: { id: "s1", speaker: "other", source: "stt", text: "何名様ですか", startMs: 0, endMs: 1, timing: "provider" } })
    const entry = conversation.getSnapshot().entries[0]
    conversation.recordSpeakLine({ id: "sp1", ja: "ふたりです。", zh: "两位。", fromZh: "两个人", said: false })
    expect(isReplyStale(conversation.getSnapshot(), entry)).toBe(false)
    conversation.recordSpeakLine({ id: "sp1", ja: "ふたりです。", zh: "两位。", fromZh: "两个人", said: true })
    expect(isReplyStale(conversation.getSnapshot(), entry)).toBe(true)
  })
})
