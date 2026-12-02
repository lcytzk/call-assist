import { readingOf } from "../stt-session.ts"
import { extractJson, ReplyError, stripWordSpaces } from "./answer.ts"
import { DEFAULT_DIFFICULTY, heteronymList, LEVELS } from "./prompt.ts"
import type { Difficulty, PrepPhrase, PrepWord, TidyPrep, TidyResult } from "./types.ts"

export { inventedNumbers } from "./tidy-numbers.ts"

export const MAX_TIDY_INPUT_CHARS = 3000
export const MAX_PREP_WORDS = 12
export const MAX_PREP_PHRASES = 8
const MAX_PREP_JA_CHARS = 40
const SECTIONS = ["要办的事", "我的信息", "要求与底线", "想问的问题", "其他"]

const PREP_ITEM_JA = {
  type: "string",
  description: "正常的日语书写，不加空格、读音、括号",
} as const

export const TIDY_SCHEMA = {
  type: "object",
  properties: {
    tidy: {
      type: "string",
      description:
        "整理后的纯文本：小标题单独一行，下面用「- 」开头的短句逐条列出",
    },
    prep: {
      type: "object",
      description: "给用户提前预习的日语单词和常用句（建议，不是整理的一部分）",
      properties: {
        words: {
          type: "array",
          description: `这通电话里用户可能要说或要听懂的单词，${MAX_PREP_WORDS} 个左右`,
          items: {
            type: "object",
            properties: { ja: PREP_ITEM_JA, zh: { type: "string" } },
            required: ["ja", "zh"],
            additionalProperties: false,
          },
        },
        phrases: {
          type: "array",
          description: `这通电话里可能用到的短句，${MAX_PREP_PHRASES} 句左右`,
          items: {
            type: "object",
            properties: {
              ja: PREP_ITEM_JA,
              zh: { type: "string" },
              when_zh: {
                type: "string",
                description: "什么时候用，一小句中文",
              },
            },
            required: ["ja", "zh", "when_zh"],
            additionalProperties: false,
          },
        },
      },
      required: ["words", "phrases"],
      additionalProperties: false,
    },
  },
  required: ["tidy", "prep"],
  additionalProperties: false,
} as const

export interface TidyRequest {
  system: string
  prompt: string
  schema: typeof TIDY_SCHEMA
}

function buildTidySystemPrompt(difficulty: Difficulty): string {
  return `你是整理文字和准备预习材料的助手。用户是日语初学者（只会读假名），在打日语电话之前，随手写了一段「本次通话主题」，可能没有条理。你要做两件互相独立的事：
一、把主题整理成分点的要点（tidy），让后面的助手更容易读懂；
二、列出这通电话里用户可能用到的日语单词和常用句（prep），让用户提前预习。
只输出一个 json 对象，不要输出任何别的文字：{"tidy": "整理后的文字", "prep": {"words": [{"ja": "日语单词", "zh": "中文意思"}], "phrases": [{"ja": "日语短句", "zh": "中文意思", "when_zh": "什么时候用"}]}}。

【一、tidy：整理】
tidy 的格式：纯文本。按内容分成几个小标题，每个小标题单独一行，下面用「- 」开头的短句逐条列出。小标题只能从这几个里选，没有内容的不要写：${SECTIONS.map((name) => `「${name}」`).join("")}（「我的信息」指姓名、人数、时间、电话等）。不要用 markdown 的 #、**、表格。

整理的严格规则（只适用于 tidy，不适用于 prep）：
1. 不增加原文里没有的任何事实、数字、名字、偏好或背景，也不要推测、补全（原文没说几点，就不要写几点）。
2. 不丢掉原文的任何信息，每个意思都要出现，包括备选（「如果没有……也行」）和否定（「……不要」）。
3. 人名、电话、数字、金额、时间保持用户原样的写法，不换算、不改格式、不翻译（「7点」不要写成「19:00」）。
4. 只调整顺序、归类和措辞（口语改成简短的书面语）。日语词原样保留。
5. 内容很少就保持很少，不要为了凑标题而拆分。

【二、prep：预习建议】
prep 是给用户事先看一眼的建议，不是整理结果，上面「不增加原文里没有的内容」的规则不限制它：可以放这类电话里常用的固定说法（例如もしもし、予約をおねがいします、もういちどおねがいします、ゆっくりおねがいします）。但不要编造具体的姓名、电话、金额、日期或时间，原文里有的才可以用。
- words：${MAX_PREP_WORDS} 个左右，这通电话里用户可能要说出口、或可能听到对方说的单词（东西、动作、时间、数量、问法里的关键词）。zh 写中文意思。
- phrases：${MAX_PREP_PHRASES} 句左右，用户很可能要说的短句，每句只有一句话，用「です・ます」，贴合这次主题，不要把整个主题塞进一句；when_zh 用一小句中文说明什么时候用（例如「开头确认是不是这家店」「没听清时」）。
- 单词和句子都不能超出下面的难度范围（这是回复的难度规则，预习同样遵守，句子只有一句，不要用多句）：${LEVELS[difficulty]}
- ja 是正常的日语书写，词与词之间不要加空格，不要写读音注释、括号、罗马字（程序会自己加注音）。读音有歧义的词必须写成平假名，例如：${heteronymList()}。其他你不能百分之百确定读音唯一的汉字词也写成平假名，不用生僻汉字。数字只在时间、金额、人数、个数、日期里用阿拉伯数字，其他数字写假名。
- 不重复；主题里完全没有对应场景的不要硬凑。

例子：
原文：明天晚上7点 两个人 想坐包间 没有也行 我叫梁 问下要不要订金
输出：{"tidy":"要办的事\n- 预约明天晚上 7 点，两个人\n- 想坐包间，没有包间也行\n我的信息\n- 我叫梁\n想问的问题\n- 要不要订金","prep":{"words":[{"ja":"予約","zh":"预约"},{"ja":"あした","zh":"明天"},{"ja":"こしつ","zh":"包间"},{"ja":"ふたり","zh":"两个人"},{"ja":"予約金","zh":"订金"},{"ja":"名前","zh":"名字"}],"phrases":[{"ja":"もしもし。","zh":"喂。","when_zh":"电话接通后"},{"ja":"予約をお願いします。","zh":"我想预约。","when_zh":"说明来意"},{"ja":"あした、しちじにふたりです。","zh":"明天 7 点，两个人。","when_zh":"说预约的时间和人数"},{"ja":"こしつはありますか。","zh":"有包间吗？","when_zh":"问包间"},{"ja":"もう一度お願いします。","zh":"请再说一遍。","when_zh":"没听清时"}]}}`
}

export function buildTidyRequest(
  topic: string,
  difficulty: Difficulty = DEFAULT_DIFFICULTY
): TidyRequest {
  return {
    system: buildTidySystemPrompt(difficulty),
    prompt: `【原文】\n${topic.trim()}\n\n输出 json。`,
    schema: TIDY_SCHEMA,
  }
}

export function checkDifficulty(value: unknown): Difficulty {
  return value === "n4" ? "n4" : DEFAULT_DIFFICULTY
}

export function checkTidyInput(topic: unknown): string {
  if (typeof topic !== "string" || !topic.trim()) throw new ReplyError("bad_request", "没有要整理的文字")
  if (topic.length > MAX_TIDY_INPUT_CHARS) throw new ReplyError("bad_request", `主题太长，整理不了（超过 ${MAX_TIDY_INPUT_CHARS} 字）`)
  return topic
}

function prepText(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function prepEntries(value: unknown, limit: number): { ja: string; zh: string; when: string }[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const entries: { ja: string; zh: string; when: string }[] = []
  for (const item of value) {
    const record = asRecord(item)
    const ja = stripWordSpaces(prepText(record.ja))
    const zh = prepText(record.zh)
    if (!ja || !zh || [...ja].length > MAX_PREP_JA_CHARS || seen.has(ja)) continue
    seen.add(ja)
    entries.push({ ja, zh, when: prepText(record.when_zh) })
    if (entries.length === limit) break
  }
  return entries
}

function readingFor(ja: string) {
  return readingOf(ja) ?? { chunks: [], kana: ja }
}

/** The kana comes from our own reader, as for replies; a missing or malformed prep just means nothing to preview. */
export function finalizePrep(value: unknown): TidyPrep {
  const record = asRecord(value)
  const words: PrepWord[] = prepEntries(record.words, MAX_PREP_WORDS).map(({ ja, zh }) => ({ ja, zh, reading: readingFor(ja) }))
  const phrases: PrepPhrase[] = prepEntries(record.phrases, MAX_PREP_PHRASES).map(({ ja, zh, when }) => ({ ja, zh, when, reading: readingFor(ja) }))
  return { words, phrases }
}

export function finalizeTidy(raw: unknown): TidyResult {
  const record = asRecord(extractJson(raw))
  const tidy = record.tidy
  if (typeof tidy !== "string" || !tidy.trim()) throw new ReplyError("bad_output", "模型的 JSON 里没有整理后的文字（tidy）")
  return { tidy: tidy.trim(), prep: finalizePrep(record.prep) }
}
