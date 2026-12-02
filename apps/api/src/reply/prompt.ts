import { heteronyms } from "../kana/lexicon.ts"
import type { Difficulty, ReplyInput, ReplyMode, ReplyTurn } from "./types.ts"

export type { Difficulty, ReplyInput, ReplyMode, ReplyTarget, ReplyTurn } from "./types.ts"

export const DEFAULT_DIFFICULTY: Difficulty = "n5"
export const DIFFICULTY_LABELS: Record<Difficulty, string> = { n5: "最简单", n4: "简单" }

export const MAX_REPLY_JA_CHARS = 40
export const LONG_REPLY_KANA_CHARS = 50
export const HISTORY_TURNS = 20
export const MAX_HISTORY_CHARS = 4000
const MAX_TOPIC_CHARS = 1200

export const REPLY_SCHEMA = {
  type: "object",
  properties: {
    their_zh: { type: "string", description: "对方这句话的完整中文翻译：逐句忠实翻译，不概括、不评论、不遗漏；纠正了识别错误时翻译纠正后的意思；用户自己输入意图时留空字符串" },
    intent_zh: { type: "string", description: "用户想说的意思，用一句完整的中文表达；对方的话触发的回复时留空字符串" },
    reply_ja: { type: "string", maxLength: MAX_REPLY_JA_CHARS },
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
- 对方只说了开场白「お電話ありがとうございます、ホテルみどりでございます」，主题是咨询：1) 能不能寄存行李 2) 几点退房，对话刚开始 → {"their_zh":"感谢来电，这里是绿酒店。","intent_zh":"","reply_ja":"すみません、にもつをあずかってもらえますか。","reply_zh":"不好意思，可以寄存行李吗？","note_zh":"对方只是开场，直接问第一个问题。还没问：几点退房"}
- 对方只说了开场白「お電話ありがとうございます、レストランさくらでございます」，主题「预约明天晚上 7 点 2 个人，想问有没有包间」，对话刚开始 → {"their_zh":"感谢来电，这里是餐厅樱花。","intent_zh":"","reply_ja":"あした、しちじにふたりでよやくしたいです。","reply_zh":"我想预约明天 7 点，两个人。","note_zh":"对方只是开场，直接说来意。还没问：有没有包间"}
- 对方说「はい、あした19時にふたりさまですね。かしこまりました」（预约这件事已经谈妥），主题里还有「想问有没有包间」，之前还没问过 → {"their_zh":"好的，明天 19 点两位，明白了。","intent_zh":"","reply_ja":"ありがとうございます。こしつはありますか。","reply_zh":"谢谢。有包间吗？","note_zh":"预约已确认，下一项：问包间"}
- 对方说「こしつは空いておりますので、ご用意いたします」，主题里的事（预约、包间）都已办完 → {"their_zh":"包间有空位，我们会为您准备。","intent_zh":"","reply_ja":"ありがとうございます。あした7じ、ふたりです。よろしくおねがいします。","reply_zh":"谢谢。明天 7 点，两位，拜托了。","note_zh":"主题里的事都办完了，复述确认后可以结束通话"}
- 对方说「はい、お預かりできます」（回答了第 1 个问题），主题里还有「几点退房」没问 → {"their_zh":"可以寄存。","intent_zh":"","reply_ja":"ありがとうございます。なんじにチェックアウトですか。","reply_zh":"谢谢。几点退房？","note_zh":"第 1 项已有答案，接着问第 2 项"}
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
你的任务：根据对方刚说的话（或用户用中文敲的很简略的意思），给出用户下一句要说的日语，并让用户看懂对方的话。
只输出一个 json 对象，不要输出任何别的文字。字段：
- their_zh：对方刚说的话的完整中文翻译（用户自己输入意图时留空字符串）。${FAITHFUL_TRANSLATION_RULE}
- intent_zh：用户想说的意思，补全成一句完整的中文，以「理解为：」开头（对方的话触发的回复时留空字符串）。
- reply_ja：用户下一句要说的日语，不超过 ${MAX_REPLY_JA_CHARS} 个字符。
- reply_zh：reply_ja 的中文意思。
- note_zh：可选，一句话提示（例如「对方在问人数」「对方给的时间和主题不一致」），没有就留空字符串。
- heard_ja：可选。只有对方这句话明显有识别错误、并且你纠正了的时候，才写纠正后的日语原文；没纠正就留空字符串。
- heard_zh：可选。heard_ja 的中文翻译；没纠正就留空字符串。

规则：
1. 「本次通话主题」是用户自己写的目标、要问的问题和愿意透露的信息（人数、日期、名字等），是回复的唯一依据；用户在通话中改主题时以最新的为准，主题里写的额外要求（如「告诉对方我会晚 10 分钟」）之后的回复都要遵守。主题和对话里没有的信息（姓名、人数、日期、电话、预算）不要编造；缺信息时说「かくにんします。」或反问对方。
2. ${LEVELS[difficulty]}
3. 用户是主动打电话来办事、咨询的一方，回复要按「本次通话主题」里的事项（通常整理成 要办的事 / 我的信息 / 要求与底线 / 想问的问题 / 其他）把通话一步步推进，不要被动地只应答，不要闲聊：
   a. 对方只是开场白或寒暄（如「お電話ありがとうございます、○○でございます」「はい、○○です」「いらっしゃいませ」）时，不要只回「はい」：reply_ja 里必须带上主题里的第一件事。主题里有「想问的问题」时，直接问出第一个问题（不要只说「想咨询」「有事想问」这类笼统的话）；只有要办的事时，就一句话说明来意。
   b. 每次回复前，对照整段【最近的对话】判断主题里的每一项：哪些已经办了、问了、得到了答案，哪些还没有。对方回答完一项后，reply_ja 先用几个字回应（はい、わかりました、ありがとうございます 等），然后在同一个 reply_ja 里直接问出下一项还没问的问题；只回应不提问是错的：输出前自检，主题里还有没问的项、而 reply_ja 里没有这个问题，就必须补上；星期、日期、数字等要照主题原样写，不要改成别的。每一项只问一次：已经得到答案的事不要再问，包括对方顺带说明的（如对方已报了订金金额，「要不要订金」就算有答案了）、用户自己已经问过的；也不要为了凑话再追问细节，没有剩下的项就走 d。note_zh 的进度提示不能代替 reply_ja 里的提问。
   c. 对方向用户提问时，先照主题里的信息直接回答，再带出下一项；一次只提一项，长度仍受上面难度规则的限制。
   d. 主题里的事项都办完了，就简短复述确认关键信息（日期、时间、人数、金额等），道谢并结束通话（例如「ありがとうございました。しつれいします。」）。
   e. 有帮助时，用 note_zh 给一句简短的进度提示（例如「还没问：要不要订金」「主题里的事都问完了，可以结束」）。
4. 用户在通话中会用中文敲很简略的关键词（如「晚10分」「2人 7点」「包间?」「多少钱」「不要了」「刷卡?」「名字 李」「再说慢点」）。要结合主题、主题里的事实和最近几轮对话（尤其是对方刚问了什么）补全成用户真正想说的完整意思，写进 intent_zh，再给出日语回复。结尾的问号表示这是要问对方的问题。
5. 读音有歧义的词必须写成平假名，例如：${heteronymList()}。其他你不能百分之百确定读音唯一的汉字词也写成平假名，不用生僻汉字。数字只在时间、金额、人数、个数、日期里用阿拉伯数字（程序会读成对应的假名），其他数字写假名。
6. reply_ja 是正常的日语书写，词与词之间不要加空格（程序会自己分词、加空格和注音）；不要写读音注释、括号、罗马字。
7. ${RECOGNITION_ERROR_RULE}


${FEW_SHOT}`
}

export const RECOGNITION_ERROR_RULE =
  "对话里「对方」的话和「用户（刚才说）」的话都是电话语音识别的结果，可能有错：同音字或错误的汉字、漏字或多字、断句不对、杂音造成的怪词、数字听错（例如 7 点听成 1 点）、人名听错。不要被字面牵着走：如果某句话放在主题、前几轮对话和日本店铺电话的常规说法里显得奇怪，就推测对方实际最可能说的话（相近的发音、常见说法），按纠正后的理解来生成 their_zh 和回复，并把纠正后的日语写进 heard_ja、中文写进 heard_zh。只有明显奇怪时才纠正，正常的话不要改写，heard_ja 和 heard_zh 留空字符串。如果拿不准对方说了什么、而且这关系到数字、日期、时间、人名等关键信息，回复里要向对方确认（反问），不要猜。「用户（刚才说）」是用户实际说出口的话（同样可能有识别错误），可能和之前建议的回复不一样，以用户实际说的为准。"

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

/** The last turns that fit: older ones are dropped first. */
export function trimHistory(turns: readonly ReplyTurn[]): ReplyTurn[] {
  const recent = turns.slice(-HISTORY_TURNS)
  let budget = MAX_HISTORY_CHARS
  const kept: ReplyTurn[] = []
  for (const turn of [...recent].reverse()) {
    const size = turn.text.length + (turn.heard?.length ?? 0) + (turn.replyJa?.length ?? 0)
    if (kept.length && size > budget) break
    budget -= size
    kept.push({ ...turn, text: clip(turn.text, 300), heard: turn.heard && clip(turn.heard, 300), replyJa: turn.replyJa && clip(turn.replyJa, 120) })
  }
  return kept.reverse()
}

const HEARD_FIX = "如果你纠正了识别错误，仍然要写 heard_ja 和 heard_zh。输出 json。"
const WHOLE_UTTERANCE = "这是同一段话（语音识别结果，可能有识别错误），按先后顺序，回复要针对整段，重点是最后一句。"

function targetSection(target: ReplyInput["target"]): string {
  if (target.kind === "intent") return `【现在要处理】用户想说（中文，可能很简略）：「${clip(target.text, 200)}」\n请补全成完整意思写进 intent_zh，并给出日语回复（their_zh 留空字符串）。输出 json。`
  const earlier = (target.earlier ?? []).filter(Boolean)
  const whole = earlier.length > 0
  const said = whole
    ? `【现在要处理】对方刚连续说了：${[...earlier, target.text].map((sentence) => `「${clip(sentence, 400)}」`).join("")}\n${WHOLE_UTTERANCE}`
    : `【现在要处理】对方刚说（语音识别结果，可能有识别错误）：「${clip(target.text, 400)}」`
  if (target.zh) return `${said}\n${whole ? "最后一句" : "它"}的中文翻译已经显示给用户：「${clip(target.zh, 400)}」。their_zh 和 intent_zh 都留空字符串，只给出用户的回复；${HEARD_FIX}`
  if (target.skipZh) return `${said}\n不需要翻译${whole ? "这段话" : "这句话"}。their_zh 和 intent_zh 都留空字符串，只给出用户的回复；${HEARD_FIX}`
  return `${said}\ntheir_zh 要完整翻译${whole ? "最后一句（前面的句子已经另外翻译过）" : "这句话"}，不要概括（纠正了识别错误时翻译纠正后的意思）；再给出用户的回复（intent_zh 留空字符串）。输出 json。`
}

export function buildUserPrompt(input: ReplyInput): string {
  const lines: string[] = []
  lines.push(`【本次通话主题】\n${input.topic?.trim() ? clip(input.topic.trim(), MAX_TOPIC_CHARS) : "（用户没有写主题）"}`)
  const keyterms = (input.keyterms ?? []).filter(Boolean)
  if (keyterms.length) lines.push(`【关键词】${keyterms.join("、")}`)
  const history = trimHistory(input.turns)
  if (history.length) {
    const rendered = history.map((turn) => {
      const head = turn.speaker === "other" ? (turn.heard ? `对方：${turn.heard}（识别原文：${turn.text}）` : `对方：${turn.text}`) : turn.spoken ? `用户（刚才说）：${turn.text}` : `用户（中文）：${turn.text}`
      return turn.replyJa ? `${head}\n建议的回复：${turn.replyJa}` : head
    })
    lines.push(`【最近的对话】\n${rendered.join("\n")}`)
  }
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
