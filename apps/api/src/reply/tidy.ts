import { extractJson, ReplyError } from "./answer.ts"

export const MAX_TIDY_INPUT_CHARS = 3000
const SECTIONS = ["要办的事", "我的信息", "要求与底线", "想问的问题", "其他"]

export const TIDY_SCHEMA = {
  type: "object",
  properties: { tidy: { type: "string", description: "整理后的纯文本：小标题单独一行，下面用「- 」开头的短句逐条列出" } },
  required: ["tidy"],
  additionalProperties: false,
} as const

export interface TidyRequest {
  system: string
  prompt: string
  schema: typeof TIDY_SCHEMA
}

const SYSTEM_PROMPT = `你是整理文字的助手。用户在打日语电话之前，随手写了一段「本次通话主题」，可能没有条理。你只负责把它整理成分点的要点，让后面的助手更容易读懂。
只输出一个 json 对象，不要输出任何别的文字：{"tidy": "整理后的文字"}。

tidy 的格式：纯文本。按内容分成几个小标题，每个小标题单独一行，下面用「- 」开头的短句逐条列出。小标题只能从这几个里选，没有内容的不要写：${SECTIONS.map((name) => `「${name}」`).join("")}（「我的信息」指姓名、人数、时间、电话等）。不要用 markdown 的 #、**、表格。

严格规则：
1. 不增加原文里没有的任何事实、数字、名字、偏好或背景，也不要推测、补全（原文没说几点，就不要写几点）。
2. 不丢掉原文的任何信息，每个意思都要出现，包括备选（「如果没有……也行」）和否定（「……不要」）。
3. 人名、电话、数字、金额、时间保持用户原样的写法，不换算、不改格式、不翻译（「7点」不要写成「19:00」）。
4. 只调整顺序、归类和措辞（口语改成简短的书面语）。日语词原样保留。
5. 内容很少就保持很少，不要为了凑标题而拆分。

例子：
原文：明天晚上7点 两个人 想坐包间 没有也行 我叫梁 问下要不要订金
输出：{"tidy":"要办的事\\n- 预约明天晚上 7 点，两个人\\n- 想坐包间，没有包间也行\\n我的信息\\n- 我叫梁\\n想问的问题\\n- 要不要订金"}`

export function buildTidyRequest(topic: string): TidyRequest {
  return { system: SYSTEM_PROMPT, prompt: `【原文】\n${topic.trim()}\n\n输出 json。`, schema: TIDY_SCHEMA }
}

export function checkTidyInput(topic: unknown): string {
  if (typeof topic !== "string" || !topic.trim()) throw new ReplyError("bad_request", "没有要整理的文字")
  if (topic.length > MAX_TIDY_INPUT_CHARS) throw new ReplyError("bad_request", `主题太长，整理不了（超过 ${MAX_TIDY_INPUT_CHARS} 字）`)
  return topic
}

const DIGIT_RUN = /\d+/g

/** Digits the model made up are the likeliest damage to a call, and the cheapest to catch. */
export function inventedNumbers(original: string, tidy: string): string[] {
  const source = original.normalize("NFKC")
  return [...new Set(tidy.normalize("NFKC").match(DIGIT_RUN) ?? [])].filter((run) => !source.includes(run))
}

export function finalizeTidy(raw: unknown, original: string): { tidy: string } {
  const value = extractJson(raw)
  const tidy = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).tidy : undefined
  if (typeof tidy !== "string" || !tidy.trim()) throw new ReplyError("bad_output", "模型的 JSON 里没有整理后的文字（tidy）")
  const invented = inventedNumbers(original, tidy)
  if (invented.length) throw new ReplyError("bad_output", `整理结果里出现了原文没有的数字（${invented.join("、")}），已丢弃，请重试`)
  return { tidy: tidy.trim() }
}
