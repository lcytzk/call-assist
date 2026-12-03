/**
 * Live mode of dialogue-sim: DeepSeek plays the other side from a hidden fact sheet, our reply pipeline
 * answers every line, and a separate judge call grades the whole call. The counterpart and the judge
 * know nothing of the reply prompt's rules, so they cannot be steered by them.
 */
import { finalizeAnswer } from "../src/reply/answer.ts"
import { callDeepSeek, type DeepSeekSettings, type DeepSeekThinking, TIDY_MAX_TOKENS } from "../src/reply/deepseek.ts"
import { buildReplyRequest, type Difficulty, type ReplyRequest, type ReplyTurn } from "../src/reply/prompt.ts"
import { buildTidyRequest, finalizeTidy } from "../src/reply/tidy.ts"

export interface LiveScenario {
  name: string
  topic: string
  organisation: string
  opening: string
  factSheet: string
  /** What the user, who knows it themself, says right after a suggestion asks the other side to wait (the hint told them to prepare it). */
  userSupplies: string
}

export const LIVE_SCENARIOS: LiveScenario[] = [
  {
    name: "愛育病院（分娩予約の申込み状況）",
    topic: `【要办的事】确认前段时间邮寄出去的分娩预约申请现在是什么状况；确认是不是已经预约完成了
【我的信息】在锦糸町站前诊所（錦糸町駅前クリニック）做产检；通过这家诊所的半开放系统（セミオープンシステム）寄出了申请表，书面材料已提交，4,000 日元已转账
【想问的问题】
1) 现在的进度
2) 是不是已经预约成功
3) 医院是不是给我打过电话但我没接到
4) 大概什么时候能有回复`,
    organisation: "愛育病院の分娩予約の事務窓口",
    opening: "愛育病院です。",
    factSheet: `- 申込書は届いている。紹介元は錦糸町駅前クリニック（セミオープンシステム）。4,000円の入金も確認できる。
- 現在は審査中で、分娩予約はまだ確定していない。
- 先週一度、申込書の記載内容の確認のために電話したが、出なかった（留守電は残していない）。
- 審査結果は二週間ほどで、電話でお知らせする。
- 最初に、相手の用件を聞いた後で、名前と生年月日を聞く。照合のため、どちらの紹介元かも聞く。`,
    userSupplies: "りです。せいねんがっぴは、1990ねん3がつ5にちです。",
  },
  {
    name: "区役所（住民票の郵送申請の状況）",
    topic: `【要办的事】确认上周邮寄出去的住民票申请办得怎么样了
【我的信息】姓李；上周寄出了申请表，附了 300 日元的手续费（定额小为替）；希望寄到申请表上写的地址
【想问的问题】
1) 申请现在办到哪一步了
2) 大概什么时候能寄到
3) 手续费有没有问题`,
    organisation: "みどり区役所の戸籍住民課",
    opening: "はい、みどり区役所、戸籍住民課です。",
    factSheet: `- 郵送の申請書は届いており、現在処理中。
- 定額小為替は300円分、金額に問題はない。
- 発送は三日後（営業日）の予定で、普通郵便で届く。
- 最初に、相手の用件を聞いた後で、お名前と、申請書に書いた住所の確認を求める（住所は本人確認のため必ず聞く）。`,
    userSupplies: "じゅうしょは、とうきょうとみどりくさくら1ちょうめ2ばん3ごうです。",
  },
]

type Ask = (system: string, prompt: string, options: { thinking: DeepSeekThinking; maxTokens?: number; timeoutMs?: number }) => Promise<{ json: Record<string, unknown>; durationMs: number }>

export function makeAsk(settings: Omit<DeepSeekSettings, "thinking" | "maxTokens">): Ask {
  return async (system, prompt, options) => {
    const answer = await callDeepSeek({ system, prompt } as unknown as ReplyRequest, { ...settings, thinking: options.thinking, maxTokens: options.maxTokens, timeoutMs: options.timeoutMs })
    return { json: JSON.parse(answer.text) as Record<string, unknown>, durationMs: answer.durationMs }
  }
}

function counterpartSystem(scenario: LiveScenario): string {
  return `あなたは${scenario.organisation}で電話を受けている日本人の職員です。電話をかけてきた人（外国人で、日本語が得意ではない）の用件に、自然で丁寧な日本語で対応してください。
下の「手元の情報」だけを根拠にし、聞かれていないことは自分から言わず、載っていないことは「確認できません」「わかりかねます」と答えます。相手の日本語が聞き取りにくい・意味が通らないときは聞き返してください。
一回の発言は一〜二文。用件が済んで相手が礼を言って切る様子なら、挨拶をして電話を終えます。
json だけを出力してください：{"line":"あなたの発言（日本語のみ）","end_call":電話を終える発言なら true、そうでなければ false}

手元の情報：
${scenario.factSheet}`
}

function transcriptText(lines: { who: "other" | "me"; ja: string }[]): string {
  return lines.map((line) => `${line.who === "other" ? "職員" : "相手"}：${line.ja}`).join("\n")
}

const JUDGE_SYSTEM = `你是电话沟通的评审。下面是一位用户（日语初学者）打给日本机构的一通电话：先给出他的「通话主题」（目的、已知信息、想问的问题），再给出完整的通话记录（对方=职员，我=用户，日语原文）。
请评审用户这一方的表现，只输出一个 json 对象：
{
  "purpose_achieved": 通话目的是否达成（true/false）,
  "questions": [{"question": "想问的问题", "asked": true/false, "answered": true/false}],
  "opening_gave_context": 开场后，用户是否先让对方知道了他是谁/背景/目的（true/false）,
  "invented_facts": ["用户说了、但通话主题里没有的事实（姓名、日期、金额、地址等）；没有就空数组"],
  "unclear_lines": ["用户说的不自然、含糊、让对方难以理解或明显偏离推进的句子，并简述原因；没有就空数组"],
  "turns": 用户说话的次数,
  "verdict": "good" | "ok" | "bad",
  "reasons": "两三句话说明理由"
}
判断要严格：只有对方明确给出了答案才算 answered；用户在对方要求个人信息而主题里没有时说「请稍等」之类不算编造。`

export interface LiveResult {
  replyLatencies: number[]
  verdict: string
}

export async function runLive(args: { scenario: LiveScenario; run: number; ask: Ask; replyDeps: Omit<DeepSeekSettings, "thinking" | "maxTokens">; replyThinking: DeepSeekThinking; difficulty: Difficulty; maxTurns?: number; withOpening?: boolean; say: (line: string) => void }): Promise<LiveResult> {
  const { scenario, ask, replyDeps, replyThinking, difficulty, say } = args
  const maxTurns = args.maxTurns ?? 14
  say(`\n==== LIVE ${scenario.name} (run ${args.run})\n${scenario.topic}\n`)
  let opening: string | undefined
  if (args.withOpening) {
    const tidied = finalizeTidy((await callDeepSeek(buildTidyRequest(scenario.topic, difficulty), { ...replyDeps, maxTokens: TIDY_MAX_TOKENS })).text)
    opening = tidied.opening?.sentences.map((sentence) => sentence.ja).join("")
    say(`【开场白】${tidied.opening ? tidied.opening.sentences.map((sentence) => `\n  ${sentence.ja}（${sentence.zh}）`).join("") + (tidied.opening.note ? `\n  提示：${tidied.opening.note}` : "") : "（整理没有给出开场白）"}\n`)
  }
  const transcript: { who: "other" | "me"; ja: string }[] = []
  const turns: ReplyTurn[] = []
  const replyLatencies: number[] = []
  let line = scenario.opening
  let ended = false
  let supplied = false
  for (let turn = 1; turn <= maxTurns; turn++) {
    say(`[${turn}] 对方：${line}`)
    transcript.push({ who: "other", ja: line })
    if (ended) break
    const answer = await callDeepSeek(buildReplyRequest({ topic: scenario.topic, opening: turns.some((entry) => entry.speaker === "me") ? undefined : opening, turns, target: { kind: "other", text: line }, difficulty }), { ...replyDeps, thinking: replyThinking })
    const { reply } = finalizeAnswer(answer.text, { model: answer.model, durationMs: answer.durationMs })
    replyLatencies.push(answer.durationMs)
    say(`    我：${reply.ja}  (${(answer.durationMs / 1000).toFixed(1)} s)\n    中文：${reply.zh}${reply.note ? `\n    提示：${reply.note}` : ""}`)
    transcript.push({ who: "me", ja: reply.ja })
    turns.push({ speaker: "other", text: line, replyJa: reply.ja }, { speaker: "me", spoken: true, text: reply.ja })
    if (!supplied && /まって/.test(reply.ja)) {
      supplied = true
      say(`    我（用户自己补充）：${scenario.userSupplies}`)
      transcript.push({ who: "me", ja: scenario.userSupplies })
      turns.push({ speaker: "me", spoken: true, text: scenario.userSupplies })
    }
    const next = await ask(counterpartSystem(scenario), `これまでの電話：\n${transcriptText(transcript)}\n\n次の職員の発言を json で出力してください。`, { thinking: "off" })
    line = String(next.json.line ?? "").trim()
    ended = next.json.end_call === true
    if (!line) break
  }
  const judged = await ask(JUDGE_SYSTEM, `【通话主题】\n${scenario.topic}\n\n（用户自己知道、主题里没写的个人信息，被提示后会自己补充，这部分不算编造：${scenario.userSupplies}）\n\n【通话记录】\n${transcript.map((entry) => `${entry.who === "other" ? "对方" : "我"}：${entry.ja}`).join("\n")}\n\n输出 json。`, { thinking: "high", maxTokens: 4000, timeoutMs: 120_000 })
  const verdict = String(judged.json.verdict ?? "?")
  say(`\n-- 评审 (${scenario.name} run ${args.run}): ${verdict}，目的达成=${judged.json.purpose_achieved}，开场交代背景=${judged.json.opening_gave_context}，用户发言 ${judged.json.turns} 次，通话 ${turns.length / 2} 轮${ended ? "（对方结束）" : "（未结束）"}`)
  say(`问题：${JSON.stringify(judged.json.questions)}\n编造：${JSON.stringify(judged.json.invented_facts)}\n不自然：${JSON.stringify(judged.json.unclear_lines)}\n理由：${judged.json.reasons}`)
  return { replyLatencies, verdict: `${verdict}/${judged.json.purpose_achieved ? "达成" : "未达成"}${ended ? "" : "/未结束"}` }
}
