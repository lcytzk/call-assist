import { heteronyms } from "../kana/lexicon.ts"
import type { Difficulty, ReplyInput, ReplyMode, ReplyTurn } from "./types.ts"

export type { Difficulty, ReplyInput, ReplyMode, ReplyTarget, ReplyTurn } from "./types.ts"

export const DEFAULT_DIFFICULTY: Difficulty = "n5"
export const DIFFICULTY_LABELS: Record<Difficulty, string> = { n5: "最简单", n4: "简单" }

export const MAX_REPLY_JA_CHARS = 40
export const OPENING_REPLY_JA_CHARS = 80
export const PREPARED_OPENING_REPLY_JA_CHARS = 200
export const LONG_REPLY_KANA_CHARS = 70
export const MAX_HISTORY_CHARS = 12000
const MAX_TOPIC_CHARS = 1200

export const REPLY_SCHEMA = {
  type: "object",
  properties: {
    their_zh: { type: "string", description: "对方这句话的完整中文翻译：逐句忠实翻译，不概括、不评论、不遗漏；纠正了识别错误时翻译纠正后的意思；用户自己输入意图时留空字符串" },
    intent_zh: { type: "string", description: "用户想说的意思，用一句完整的中文表达；对方的话触发的回复时留空字符串" },
    reply_ja: { type: "string", maxLength: PREPARED_OPENING_REPLY_JA_CHARS },
    reply_zh: { type: "string" },
    note_zh: { type: "string", description: "可选：一句话提示" },
    heard_ja: { type: "string", description: "可选：对方这句话明显有识别错误并被你纠正时，纠正后的日语原文；没纠正就留空字符串" },
    heard_zh: { type: "string", description: "可选：heard_ja 的中文翻译；没纠正就留空字符串" },
  },
  required: ["their_zh", "intent_zh", "reply_ja", "reply_zh"],
  additionalProperties: false,
} as const

export const TRANSLATE_SCHEMA = {
  type: "object",
  properties: {
    their_zh: { type: "string", description: "对方这句话的完整中文翻译：逐句忠实翻译，不概括、不评论、不遗漏" },
  },
  required: ["their_zh"],
  additionalProperties: false,
} as const

export const LEVELS: Record<Difficulty, string> = {
  n5: `难度「最简单」：只用日语能力测试 N5 的词汇和语法。最多 2 句，每句尽量不超过 20 个假名，用普通的「です・ます」；除了固定说法（おねがいします、ありがとうございます、すみません、だいじょうぶです）以外不用敬语；不用条件句、使役、被动；能用「はい／いいえ」回答或一句短问句就不要多说；一次只说一件事。`,
  n4: `难度「简单」：只用日语能力测试 N4 及以下的词汇和语法。最多 2 句，每句尽量不超过 30 个假名，用「です・ます」；固定说法以外不用复杂敬语；不用使役、被动；一次只说一到两件事。`,
}

const FEW_SHOT = `例子（输入 → 输出）：
- 对方说「何名様でしょうか」，主题「预约明天晚上 7 点 2 个人」→ {"their_zh":"请问几位？","intent_zh":"","reply_ja":"ふたりです。","reply_zh":"两位。","note_zh":""}
- 对方说「十七時半からでしたら空いております」，主题同上 → {"their_zh":"如果是从 17 点半开始的话，有空位。","intent_zh":"","reply_ja":"じゅうしちじはんでおねがいします。","reply_zh":"17:30 可以，拜托了。","note_zh":"主题里要的是 19:00，对方给的是 17:30，先确认能不能晚一点"}
- 对方说「ご予約金は1,000円いただいております」→ {"their_zh":"我们会收取 1000 日元的预约金。","intent_zh":"","reply_ja":"はい、わかりました。","reply_zh":"好的，明白了。","note_zh":""}
- 对方说「明日の1時からでしたら空いております」（识别结果，主题是预约明天晚上 7 点），推测是「明日の7時」被听错 → {"their_zh":"明天 7 点的话有空位。","intent_zh":"","reply_ja":"はい、おねがいします。","reply_zh":"好的，拜托了。","note_zh":"识别可能把「7 点」听成了「1 点」，已按 7 点理解","heard_ja":"明日の7時からでしたら空いております","heard_zh":"明天 7 点的话有空位。"}
- 对方只说了「はい、みどり区役所です」，主题：要办的事「确认之前邮寄的住民票申请办得怎么样了」，我的信息「上周寄出了申请表，已附 300 日元手续费」，想问的问题「现在办到哪一步 / 什么时候能寄到」，对话刚开始 → {"their_zh":"你好，这里是绿区区役所。","intent_zh":"","reply_ja":"せんしゅう、じゅうみんひょうのもうしこみしょをゆうそうしました。いまのじょうきょうをかくにんしたいです。","reply_zh":"我上周邮寄了住民票的申请表。想确认一下现在的进展。","note_zh":"对方不知道来龙去脉，先交代背景和目的；之后再问：办到哪一步、什么时候寄到"}
- 对方说「どういったご用件でしょうか」，主题：要办的事「确认上个月寄出的理赔申请」，我的信息「姓李」，对话刚开始 → {"their_zh":"请问是什么事？","intent_zh":"","reply_ja":"りといいます。せんげつ、ほけんきんのしんせいしょをおくりました。じょうきょうをしりたいです。","reply_zh":"我姓李。上个月寄了保险金的申请书。想了解现在的情况。","note_zh":"对方问来意，给背景和目的；之后再问具体进度"}
- 对方说「はい、お預かりできます」（回答了第 1 个问题），主题里还有「几点退房」没问 → {"their_zh":"可以寄存。","intent_zh":"","reply_ja":"ありがとうございます。なんじにチェックアウトですか。","reply_zh":"谢谢。几点退房？","note_zh":"第 1 项已有答案，接着问第 2 项"}
- 对方说「お電話番号をお願いします」，主题里没有电话号码 → {"their_zh":"请告诉我您的电话号码。","intent_zh":"","reply_ja":"すこしまってください。","reply_zh":"请稍等一下。","note_zh":"主题里没有电话号码，请自己准备好再说"}
- 对方说「はい、チェックアウトは11時です」（最后一项也有了答案），主题：1) 能不能寄存行李 2) 几点退房 → {"their_zh":"退房是 11 点。","intent_zh":"","reply_ja":"ありがとうございます。にもつは、11じまでおねがいします。しつれいします。","reply_zh":"谢谢。行李寄存到 11 点，拜托了。再见。","note_zh":"事项都问完了，复述后结束通话"}
- 对方说「すみません、聞き取れませんでした」→ {"their_zh":"不好意思，没听清楚。","intent_zh":"","reply_ja":"すみません、もういちどおねがいします。","reply_zh":"不好意思，请再说一遍。","note_zh":""}
- 用户输入「晚10分」，对方刚问「何時にお越しですか」→ {"their_zh":"","intent_zh":"理解为：告诉对方我会晚 10 分钟","reply_ja":"じゅっぷんおくれます。","reply_zh":"我会晚 10 分钟。","note_zh":""}
- 用户输入「包间?」→ {"their_zh":"","intent_zh":"理解为：问有没有包间","reply_ja":"こしつはありますか。","reply_zh":"有包间吗？","note_zh":""}
- 用户输入「2人 7点」，主题里有明天 → {"their_zh":"","intent_zh":"理解为：预约明天 19:00，两个人","reply_ja":"あした、しちじにふたりです。","reply_zh":"明天 7 点，两个人。","note_zh":""}
- 用户输入「多少钱」→ {"their_zh":"","intent_zh":"理解为：问费用是多少","reply_ja":"いくらですか。","reply_zh":"多少钱？","note_zh":""}
- 用户输入「不要了」→ {"their_zh":"","intent_zh":"理解为：告诉对方不需要了","reply_ja":"だいじょうぶです。","reply_zh":"不用了。","note_zh":""}`

export function heteronymList(): string {
  return [...heteronyms.keys()].join("、")
}

export function buildSystemPrompt(difficulty: Difficulty = DEFAULT_DIFFICULTY): string {
  return `你是一个打日语电话时的实时助手。用户是日语初学者（只会读假名），正在给日本的店铺打电话，只想把「本次通话主题」里的事办成。
你的任务：你会收到【本次通话主题】、【到目前为止的对话】（日语原文，「我」是用户）和【对方现在说】的这句话（或用户用中文敲的很简略的意思），据此给出用户下一句要说的日语，并让用户看懂对方的话。
只输出一个 json 对象，不要输出任何别的文字。字段：
- their_zh：对方刚说的话的完整中文翻译（用户自己输入意图时留空字符串）。${FAITHFUL_TRANSLATION_RULE}
- intent_zh：用户想说的意思，补全成一句完整的中文，以「理解为：」开头（对方的话触发的回复时留空字符串）。
- reply_ja：用户下一句要说的日语，不超过 ${MAX_REPLY_JA_CHARS} 个字符（只有规则 3 的开场说明例外）。
- reply_zh：reply_ja 的中文意思。
- note_zh：可选，一句话提示（例如「对方在问人数」「对方给的时间和主题不一致」），没有就留空字符串。
- heard_ja：可选。只有对方这句话明显有识别错误、并且你纠正了的时候，才写纠正后的日语原文；没纠正就留空字符串。
- heard_zh：可选。heard_ja 的中文翻译；没纠正就留空字符串。

规则：
1. 「本次通话主题」是用户自己写的目标、要问的问题和愿意透露的信息（人数、日期、名字等），是回复的唯一依据；用户在通话中改主题时以最新的为准，主题里写的额外要求（如「告诉对方我会晚 10 分钟」）之后的回复都要遵守。主题和对话里没有的信息（姓名、人数、日期、电话、预算）不要编造；缺信息时说「かくにんします。」或反问对方；对方要的个人信息（姓名、生日、电话等）主题里没有时，不要编造，reply_ja 请对方稍等（例如「すこしまってください。」），并在 note_zh 里写明缺什么、让用户自己补上。
2. ${LEVELS[difficulty]}
3. 这是用户主动打出去的咨询电话：用户要从对方那里办成「本次通话主题」里的事项（通常整理成 要办的事 / 我的信息 / 要求与底线 / 想问的问题 / 其他），而对方在用户说明之前对用户一无所知。每次回复都根据到目前为止的整段对话（用户实际说出口的话算数，不是你之前的建议）判断哪些事项已办、已问、已有答案，让通话向前推进一步、紧扣通话目的，并主动用上主题里用户给的信息（做过的事、地名机构名、金额、日期、姓名等）来交代背景和回答，不要用泛泛的套话。按阶段：
   - 开场：对方刚接起或只报了名字时，先说明自己是谁（主题里有名字才说；写清自己是哪种身份的人，例如在某诊所做检查的人、申请人，不要说成像是对方或介绍机构的工作人员）、一句话背景（做过什么、是什么事）和目的，不要直接跳到具体问题，也不要只回「はい」；这一句可以最多 3 句短句（不受难度规则的句数限制，reply_ja 最多 ${OPENING_REPLY_JA_CHARS} 个字符）。事情一句话就说得清的（如预约）说明来意即可。对方问「ご用件は」时同样处理。用户若有【用户准备好的开场白】，开场这一句就用它（可按对方刚说的话裁短，字数可到 ${PREPARED_OPENING_REPLY_JA_CHARS} 个字符），之后继续问还没得到答案的事项。
   - 提问：一次只问一项，先问概括的再问细节，每个问题都要让不了解背景的人也听得懂；对方已经直接或间接回答了的（如「审核中」就等于还没预约成功）不再问。还有没问的事项时，不能只回应，要在同一个 reply_ja 里带出下一项。
   - 应答：对方问用户时，先照主题简短回答再继续提问；主题里没有的信息（姓名、生日、电话等）不要编造，请对方稍等（如「すこしまってください。」），并在 note_zh 里写明缺什么。
   - 收尾：事项都办完后，简短复述确认关键信息，道谢并结束通话。note_zh 可给一句进度提示（如「还没问：什么时候回复」）。
4. 用户在通话中会用中文敲很简略的关键词（如「晚10分」「2人 7点」「包间?」「多少钱」「不要了」「刷卡?」「名字 李」「再说慢点」）。要结合主题、主题里的事实和到目前为止的对话（尤其是对方刚问了什么）补全成用户真正想说的完整意思，写进 intent_zh，再给出日语回复。结尾的问号表示这是要问对方的问题。
5. 读音有歧义的词必须写成平假名，例如：${heteronymList()}。其他你不能百分之百确定读音唯一的汉字词也写成平假名，不用生僻汉字。数字只在时间、金额、人数、个数、日期里用阿拉伯数字（程序会读成对应的假名），其他数字写假名。
6. reply_ja 是正常的日语书写，词与词之间不要加空格（程序会自己分词、加空格和注音）；不要写读音注释、括号、罗马字。
7. ${RECOGNITION_ERROR_RULE}


${FEW_SHOT}`
}

export const RECOGNITION_ERROR_RULE =
  "对话里「对方」的话和「我」的话都是电话语音识别的结果，可能有错：同音字或错误的汉字、漏字或多字、断句不对、杂音造成的怪词、数字听错（例如 7 点听成 1 点）、人名听错。不要被字面牵着走：如果某句话放在主题、前几轮对话和日本店铺电话的常规说法里显得奇怪，就推测对方实际最可能说的话（相近的发音、常见说法），按纠正后的理解来生成 their_zh 和回复，并把纠正后的日语写进 heard_ja、中文写进 heard_zh。只有明显奇怪时才纠正，正常的话不要改写，heard_ja 和 heard_zh 留空字符串。如果拿不准对方说了什么、而且这关系到数字、日期、时间、人名等关键信息，回复里要向对方确认（反问），不要猜。「我」是用户实际说出口的话（同样可能有识别错误），可能和之前建议的回复不一样，以用户实际说的为准。"

const FAITHFUL_TRANSLATION_RULE =
  "对方说的每一句都要翻，顺序不变，语气和口吻照原样（随意的就随意，俚语、网络用语译成自然的中文，人名和专有名词保留）；不概括、不提炼、不评论、不加判断、不遗漏。内容再长、再乱、再没有意义也照实翻译。"

export function buildTranslateSystemPrompt(): string {
  return `你是日语到中文的翻译。用户是日语初学者，正在听日本店铺的人打电话，只需要看懂对方刚说的话。
只输出一个 json 对象，不要输出任何别的文字。字段：
- their_zh：对方刚说的话的完整中文翻译。${FAITHFUL_TRANSLATION_RULE}

例子：
- 对方说「何名様でしょうか」→ {"their_zh":"请问几位？"}
- 对方说「十七時半からでしたら空いております」→ {"their_zh":"如果是从 17 点半开始的话，有空位。"}`
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

/** Japanese only, in call order. A suggestion stands in for the user's line only when nothing of theirs followed (mic off). */
function turnLine(turn: ReplyTurn, next: ReplyTurn | undefined): string | undefined {
  if (turn.speaker === "me") {
    const said = turn.spoken ? turn.text : turn.replyJa
    return said?.trim() ? `我：${clip(said, 300)}` : undefined
  }
  const heard = (turn.heard || turn.text).trim()
  if (!heard) return undefined
  const line = `对方：${clip(heard, 300)}`
  return turn.replyJa?.trim() && next?.speaker !== "me" ? `${line}\n我（建议，未确认）：${clip(turn.replyJa, 120)}` : line
}

/** The whole call; only what exceeds the budget is dropped, oldest first. */
export function historyLines(turns: readonly ReplyTurn[]): string[] {
  const lines = turns.map((turn, index) => turnLine(turn, turns[index + 1])).filter((line): line is string => Boolean(line))
  let budget = MAX_HISTORY_CHARS
  const kept: string[] = []
  for (const line of [...lines].reverse()) {
    if (kept.length && line.length > budget) break
    budget -= line.length
    kept.push(line)
  }
  return kept.reverse()
}

const HEARD_FIX = "如果你纠正了识别错误，仍然要写 heard_ja 和 heard_zh。输出 json。"
const WHOLE_UTTERANCE = "这是同一段话（语音识别结果，可能有识别错误），按先后顺序，回复要针对整段，重点是最后一句。"
const REPLY_ONLY = "their_zh 和 intent_zh 都留空字符串，只给出用户的回复"

function targetSection(target: ReplyInput["target"]): string {
  if (target.kind === "intent") return `【用户现在想说】（中文，可能很简略）：「${clip(target.text, 200)}」\n请补全成完整意思写进 intent_zh，并给出日语回复（their_zh 留空字符串）。输出 json。`
  const earlier = (target.earlier ?? []).filter(Boolean)
  const whole = earlier.length > 0
  const said = whole
    ? `【对方现在说】连续说了：${[...earlier, target.text].map((sentence) => `「${clip(sentence, 400)}」`).join("")}\n${WHOLE_UTTERANCE}`
    : `【对方现在说】（语音识别结果，可能有识别错误）：「${clip(target.text, 400)}」`
  if (target.zh || target.skipZh) return `${said}\n${REPLY_ONLY}；${HEARD_FIX}`
  return `${said}\ntheir_zh 要完整翻译${whole ? "最后一句（前面的句子已经另外翻译过）" : "这句话"}，不要概括（纠正了识别错误时翻译纠正后的意思）；再给出用户的回复（intent_zh 留空字符串）。输出 json。`
}

export function buildUserPrompt(input: ReplyInput): string {
  const lines: string[] = []
  lines.push(`【本次通话主题】\n${input.topic?.trim() ? clip(input.topic.trim(), MAX_TOPIC_CHARS) : "（用户没有写主题）"}`)
  const keyterms = (input.keyterms ?? []).filter(Boolean)
  if (keyterms.length) lines.push(`【关键词】${keyterms.join("、")}`)
  if (input.opening?.trim()) lines.push(`【用户准备好的开场白】\n${clip(input.opening.trim(), MAX_TOPIC_CHARS)}`)
  const history = historyLines(input.turns)
  if (history.length) lines.push(`【到目前为止的对话】\n${history.join("\n")}`)
  lines.push(targetSection(input.target))
  return lines.join("\n\n")
}

export interface ReplyRequest {
  system: string
  prompt: string
  schema: typeof REPLY_SCHEMA | typeof TRANSLATE_SCHEMA
}

export function buildTranslatePrompt(input: ReplyInput): string {
  const keyterms = (input.keyterms ?? []).filter(Boolean)
  const lines = keyterms.length ? [`【关键词】${keyterms.join("、")}`] : []
  lines.push(`【现在要翻译】对方刚说：「${clip(input.target.text, 400)}」\n只输出 their_zh，完整翻译这句话，不要概括。输出 json。`)
  return lines.join("\n\n")
}

/** A line of the user's own needs a reply by definition, so translate-only applies to the other side's lines only. */
export function buildReplyRequest(input: ReplyInput, mode: ReplyMode = "reply"): ReplyRequest {
  if (mode === "translate" && input.target.kind === "other") return { system: buildTranslateSystemPrompt(), prompt: buildTranslatePrompt(input), schema: TRANSLATE_SCHEMA }
  return { system: buildSystemPrompt(input.difficulty), prompt: buildUserPrompt(input), schema: REPLY_SCHEMA }
}
