import { readingOf } from "../stt-session.ts"
import { extractJson, ReplyError, stripWordSpaces } from "./answer.ts"
import { heteronymList, historyLines, LEVELS, LONG_REPLY_KANA_CHARS } from "./prompt.ts"
import type { SpeakInput, SpeakTranslation } from "./types.ts"

export const MAX_SPEAK_INPUT_CHARS = 300
export const MAX_SPEAK_JA_CHARS = 160
const KANA = /[぀-ゟ゠-ヿ]/

export const SPEAK_SCHEMA = {
  type: "object",
  properties: {
    ja: { type: "string", maxLength: MAX_SPEAK_JA_CHARS, description: "要说给对方听的日语：自然、礼貌、简短的电话口语" },
    back_zh: { type: "string", description: "把 ja 忠实地逐句回译成中文，让用户核对意思" },
    note_zh: { type: "string", description: "可选：一句话提示（缺信息、有歧义、做了取舍时）；没有就留空字符串" },
  },
  required: ["ja", "back_zh"],
  additionalProperties: false,
} as const

const FEW_SHOT = `例子（输入 → 输出）：
- 用户说「我想预约明天晚上七点，两个人」→ {"ja":"あした、しちじにふたりでよやくをおねがいします。","back_zh":"明天 7 点，两个人，拜托预约。","note_zh":""}
- 用户说「有没有包间」→ {"ja":"こしつはありますか。","back_zh":"有包间吗？","note_zh":""}
- 用户说「不好意思我没听清，能再说一遍吗」→ {"ja":"すみません、もういちどおねがいします。","back_zh":"不好意思，请再说一遍。","note_zh":""}
- 用户说「我晚到十分钟左右」→ {"ja":"じゅっぷんぐらいおくれます。","back_zh":"我会晚 10 分钟左右。","note_zh":""}
- 用户说「那个，我叫李，上周寄了申请表」，主题里是区役所的住民票申请 → {"ja":"りといいます。せんしゅう、もうしこみしょをおくりました。","back_zh":"我姓李。上周寄出了申请书。","note_zh":""}`

export function buildSpeakSystemPrompt(difficulty: SpeakInput["difficulty"] = "n5", backTranslate = true): string {
  return `你是电话口译。用户是日语初学者，正在给日本的店铺或机构打电话。用户用中文说出自己想对电话那头说的话，你把它翻成日语，由程序用语音念给对方听。
只输出一个 json 对象，不要输出任何别的文字。字段：
- ja：要念给对方的日语。
- back_zh：${backTranslate ? "把 ja 忠实回译成中文（不是复述用户的原话；ja 里有什么就回译什么，用户据此核对意思）。" : "留空字符串。"}
- note_zh：可选，一句话提示（缺信息、有歧义、你做了取舍时），没有就留空字符串。

规则：
1. 忠实：只翻用户说的意思，不增加、不删减、不替用户做决定、不编造姓名人数日期电话等信息；用户说得含糊就照含糊翻，在 note_zh 里提醒。【本次通话主题】和【到目前为止的对话】只用来消除歧义、对上人名地名和用词，不要把里面的内容加进 ja。
2. 自然礼貌的电话口语，用「です・ます」；自己的动作用谦让的常见说法（おねがいします、いたします）；不要书面语、不要翻译腔。
3. ${LEVELS[difficulty]}用户一次说得很长时可以分成几句，但每句都要短。
4. 读音有歧义的词必须写成平假名，例如：${heteronymList()}。其他你不能百分之百确定读音唯一的汉字词也写成平假名。数字只在时间、金额、人数、个数、日期里用阿拉伯数字，其他数字写假名。
5. ja 是正常的日语书写，词与词之间不要加空格；不要写读音注释、括号、罗马字、表情符号。

${FEW_SHOT}`
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

export function buildSpeakPrompt(input: SpeakInput): string {
  const sections = [`【本次通话主题】\n${input.topic?.trim() ? clip(input.topic.trim(), 1200) : "（用户没有写主题）"}`]
  const keyterms = (input.keyterms ?? []).filter(Boolean)
  if (keyterms.length) sections.push(`【关键词】${keyterms.join("、")}`)
  const history = historyLines(input.turns.slice(-8))
  if (history.length) sections.push(`【到目前为止的对话】\n${history.join("\n")}`)
  sections.push(`【用户现在说】（中文）：「${clip(input.text.trim(), MAX_SPEAK_INPUT_CHARS)}」\n翻成日语。输出 json。`)
  return sections.join("\n\n")
}

export function buildSpeakRequest(input: SpeakInput) {
  return { system: buildSpeakSystemPrompt(input.difficulty, input.backTranslate !== false), prompt: buildSpeakPrompt(input), schema: SPEAK_SCHEMA }
}

function field(object: Record<string, unknown>, name: string): string {
  const value = object[name]
  if (value === undefined || value === null) return ""
  if (typeof value !== "string") throw new ReplyError("bad_output", `模型的 JSON 里 ${name} 不是文字`)
  return value.trim()
}

/** Checked in code: a second model call to check the first would double the wait before the user can speak. */
export function finalizeSpeak(raw: unknown, meta: { model?: string; durationMs?: number } = {}, backTranslate = true): SpeakTranslation {
  const value = extractJson(raw)
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReplyError("bad_output", "模型返回的 JSON 不是对象")
  const object = value as Record<string, unknown>
  const ja = stripWordSpaces(field(object, "ja"))
  const zh = field(object, "back_zh")
  if (!ja) throw new ReplyError("bad_output", "模型的 JSON 里 ja 是空的")
  if (!KANA.test(ja)) throw new ReplyError("bad_output", `模型给的不是日语：${clip(ja, 40)}`)
  if ([...ja].length > MAX_SPEAK_JA_CHARS) throw new ReplyError("bad_output", "模型给的日语太长了，请把话说短一点再试")
  if (!zh && backTranslate) throw new ReplyError("bad_output", "模型的 JSON 里 back_zh 是空的")
  const reading = readingOf(ja) ?? { chunks: [], kana: ja }
  const kanaLength = [...reading.kana.replace(/\s/g, "")].length
  return { ja, zh, note: field(object, "note_zh") || undefined, reading, long: kanaLength > LONG_REPLY_KANA_CHARS ? true : undefined, ...meta }
}

export function validSpeakInput(value: unknown): value is SpeakInput {
  const input = value as SpeakInput | undefined
  return Boolean(input && typeof input === "object" && typeof input.text === "string" && input.text.trim() && Array.isArray(input.turns))
}
