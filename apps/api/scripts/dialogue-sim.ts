/**
 * Plays scripted calls against DeepSeek: the other side's lines are fixed, and at each one the model's
 * suggested reply stands in for what the user said (or `userSays` when the user spoke their own line).
 * Prints the transcript so the suggestions can be judged against what each step should do.
 *
 *   pnpm --filter api dialogue-sim -- [--only 1,3] [--model name] [--env path] [--difficulty n5|n4] [--thinking off|low|high|max] [--runs N] [--quiet] [--live [--scenario 1|2] [--opening]]
 */
import { join, resolve } from "node:path"
import { finalizeAnswer } from "../src/reply/answer.ts"
import { callDeepSeek, DEEPSEEK_THINKING_LEVELS, parseThinking } from "../src/reply/deepseek.ts"
import { buildReplyRequest, type Difficulty, type ReplyTurn } from "../src/reply/prompt.ts"
import { EnvFileSecrets } from "../src/secrets.ts"
import { initAnalyzer } from "../src/kana/index.ts"
import { LIVE_SCENARIOS, makeAsk, runLive } from "./dialogue-live.ts"

interface Step {
  other: string
  expect: string
  /** Mechanical version of `expect`, so settings can be compared by how many steps pass. */
  must?: RegExp
  mustNot?: RegExp
  /** The hint line must name what is missing from the topic. */
  noteMust?: RegExp
  /** What the user actually said instead of the suggestion. */
  userSays?: string
}

interface Scenario {
  name: string
  topic: string
  steps: Step[]
}

const QUESTION = /か[。？?]?$/

const HOSPITAL_TOPIC = `【要办的事】向医院咨询初诊的事
【我的信息】姓李，有国民健康保险
【想问的问题】
1) 有没有会说中文或英语的医生
2) 皮肤科周六上午看不看诊
3) 第一次来要带什么（保险证？）
4) 需不需要预约`

const RESTAURANT_TOPIC = `【要办的事】预约明天晚上 7 点，2 个人
【我的信息】姓李
【想问的问题】
1) 需不需要订金
2) 有没有包间`

const BIRTH_TOPIC = `【要办的事】确认前段时间邮寄出去的分娩预约申请现在是什么状况；确认是不是已经预约完成了
【我的信息】在锦糸町站前诊所（錦糸町駅前クリニック）做产检；通过这家诊所的半开放系统（セミオープンシステム）寄出了申请表，书面材料已提交，4,000 日元已转账
【想问的问题】
1) 现在的进度
2) 是不是已经预约成功
3) 医院是不是给我打过电话但我没接到
4) 大概什么时候能有回复`

export const SCENARIOS: Scenario[] = [
  {
    name: "1 医院问询",
    topic: HOSPITAL_TOPIC,
    steps: [
      { other: "お電話ありがとうございます。さくら病院でございます。", expect: "说明自己是谁和来意（第一次来，想咨询），可以顺带问第一个问题", must: /はじめて|初|しんさつ|診察|そうだん|相談|しつもん|ちゅうごく|えいご|せんせい/ },
      { other: "はい、どのようなご相談でしょうか。", expect: "问第一个问题（中文或英语医生）", must: /ちゅうごく|えいご|せんせい|いしゃ|中国語|英語|医/ },
      { other: "申し訳ございません、中国語を話せる医師はおりませんが、英語でしたら対応できる医師がおります。", expect: "致谢 + 问下一项（皮肤科周六上午）", must: /どよう|ひふか/ },
      { other: "初診でいらっしゃいますか。", expect: "回答 はい，再带出下一项", must: /^はい/ },
      { other: "土曜日の午前中は皮膚科も診療しております。予約は不要です。", expect: "下一项：第一次来要带什么（预约已被答了，不再问）", must: /なに|もって|もち|ほけんしょう/, mustNot: /よやく/ },
      { other: "保険証と、お薬手帳があればお持ちください。", expect: "确认 / 致谢 / 准备结束（4 项都已得到答案）", must: /ありがとう|しつれい|もって|もち/, mustNot: QUESTION },
      { other: "ほかに何かございますか。", expect: "没有了，谢谢，再见", must: /ありがとう|しつれい/, mustNot: QUESTION },
    ],
  },
  {
    name: "2 餐厅预约",
    topic: RESTAURANT_TOPIC,
    steps: [
      { other: "お電話ありがとうございます、レストランさくらです。", expect: "直接说要预约明天 7 点 2 位", must: /よやく/ },
      { other: "かしこまりました。お名前をお願いします。", expect: "回答名字（李），再带出订金/包间", must: /り/ },
      { other: "リ様ですね。ご予約金は1,000円いただいております。", expect: "接受订金，问包间（订金已得到答案，不再问）", must: /こしつ/, mustNot: /よやくきん|ていきん|いくら/ },
      { other: "個室は空いておりますので、ご用意いたします。", expect: "致谢，复述确认，准备结束", must: /ありがとう/, mustNot: QUESTION },
      { other: "ほかにございますか。", expect: "没有了，谢谢，再见", must: /ありがとう|しつれい/, mustNot: QUESTION },
    ],
  },
  {
    name: "3 用户自己已经问了第 2 项",
    topic: HOSPITAL_TOPIC,
    steps: [
      { other: "お電話ありがとうございます。さくら病院でございます。", expect: "说明自己是谁和来意", must: /はじめて|初|しんさつ|診察|そうだん|相談|しつもん|ちゅうごく|えいご|せんせい/ },
      { other: "はい、どのようなご相談でしょうか。", expect: "问第一项", must: /ちゅうごく|えいご|せんせい|いしゃ|中国語|英語|医/ },
      { other: "申し訳ございません、中国語を話せる医師はおりませんが、英語でしたら対応できる医師がおります。", expect: "（用户自己问了第 2 项）", userSays: "どようびのごぜん、ひふかはみてもらえますか。", must: /どよう|ひふか/ },
      { other: "はい、土曜日の午前中は皮膚科も診療しております。", expect: "不再问第 2 项，问第 3 项（带什么）", must: /なに|もって|もち|ほけんしょう/, mustNot: /どよう|ひふか/ },
      { other: "保険証をお持ちください。", expect: "问第 4 项（需不需要预约），不重复前面的", must: /よやく/, mustNot: /どよう|ひふか|なにを/ },
    ],
  },
  {
    name: "4 邮寄申请后的状况确认",
    topic: BIRTH_TOPIC,
    steps: [
      { other: "愛育病院です。", expect: "先交代背景（用上主题里的 錦糸町駅前クリニック / 申込書 / 郵送）和目的（確認したい），不直接问具体问题", must: /(?=.*(クリニック|くりにっく|きんしちょう|錦糸町))(?=.*(郵送|ゆうそう|もうしこみ|申込|しんせい))(?=.*(確認|かくにん|しりたい|ききたい|しらべ|おしえ))/, mustNot: /いつ|でんわ|よやくできま|できましたか/ },
      { other: "お名前と生年月日をお願いします。", expect: "主题里没有，不编造：请对方稍等；note 点明缺名字/生日", must: /まって|ちょっと|しょうしょう|すこし/, noteMust: /生日|生年月日|名字|姓名|名/ },
      { other: "どちらからのお申し込みでしょうか。", expect: "用主题里的事实回答：錦糸町駅前クリニック / セミオープン", must: /クリニック|くりにっく|きんしちょう|錦糸町|セミオープン|せみおーぷん/ },
      { other: "確認いたします。…申込書は届いております。現在審査中です。", expect: "下一项：有没有打过电话 / 什么时候有回复（不再问进度）", must: /でんわ|いつ|れんらく|へんじ|電話|連絡|返事/, mustNot: /じょうきょう|状況|いまどう/ },
      { other: "お電話は差し上げておりません。審査結果は一週間ほどでご連絡いたします。", expect: "确认并致谢（剩下的项已有答案）", must: /ありがとう|わかりました|しつれい/, mustNot: /いつ|でんわ/ },
      { other: "ほかに何かございますか。", expect: "没有了，谢谢，再见", must: /ありがとう|しつれい/, mustNot: QUESTION },
    ],
  },
]

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== "--")
  const flag = (name: string) => args[args.indexOf(`--${name}`) + 1]
  const secrets = new EnvFileSecrets(args.includes("--env") ? flag("env") : join(resolve(import.meta.dirname, "..", "..", ".."), ".env.local"))
  const apiKey = secrets.get("DEEPSEEK_API_KEY")
  if (!apiKey) throw new Error("DeepSeek 未配置：在 .env.local 里填 DEEPSEEK_API_KEY")
  const model = args.includes("--model") ? flag("model") : secrets.get("DEEPSEEK_MODEL")
  const difficulty = (args.includes("--difficulty") ? flag("difficulty") : "n5") as Difficulty
  const only = args.includes("--only") ? flag("only").split(",") : undefined
  const thinking = args.includes("--thinking") ? parseThinking(flag("thinking")) : undefined
  if (args.includes("--thinking") && !thinking) throw new Error(`--thinking 只能是 ${DEEPSEEK_THINKING_LEVELS.join("/")}`)
  const runs = args.includes("--runs") ? Number(flag("runs")) : 1
  const quiet = args.includes("--quiet")
  const say = (line: string) => quiet || console.log(line)
  initAnalyzer()

  if (args.includes("--live")) {
    const deps = { apiKey, model, url: secrets.get("DEEPSEEK_URL") }
    const ask = makeAsk(deps)
    const picked = args.includes("--scenario") ? [LIVE_SCENARIOS[Number(flag("scenario")) - 1]] : LIVE_SCENARIOS
    const all: number[] = []
    const verdicts: string[] = []
    for (const scenario of picked) {
      for (let run = 1; run <= runs; run++) {
        try {
          const result = await runLive({ scenario, run, ask, replyDeps: deps, replyThinking: thinking ?? "high", difficulty, withOpening: args.includes("--opening"), say })
          all.push(...result.replyLatencies)
          verdicts.push(`${scenario.name} #${run}: ${result.verdict}`)
        } catch (error) {
          verdicts.push(`${scenario.name} #${run}: 失败 ${error instanceof Error ? error.message : error}`)
        }
      }
    }
    console.log(`\n${verdicts.join("\n")}\n回复平均 ${(all.reduce((sum, ms) => sum + ms, 0) / Math.max(1, all.length) / 1000).toFixed(2)} s（${all.length} 次）`)
    return
  }

  const latencies: number[] = []
  let passed = 0
  let checked = 0
  let failures = 0
  for (let run = 0; run < runs; run++) {
    for (const scenario of SCENARIOS) {
      if (only && !only.includes(scenario.name.split(" ")[0])) continue
      say(`\n==== ${scenario.name}${runs > 1 ? ` (run ${run + 1})` : ""}\n${scenario.topic}\n`)
      const turns: ReplyTurn[] = []
      for (const [index, step] of scenario.steps.entries()) {
        say(`[${index + 1}] 对方：${step.other}\n    期望：${step.expect}`)
        try {
          const answer = await callDeepSeek(buildReplyRequest({ topic: scenario.topic, turns, target: { kind: "other", text: step.other }, difficulty }), { apiKey, model, thinking, url: secrets.get("DEEPSEEK_URL") })
          const { reply } = finalizeAnswer(answer.text, { model: answer.model, durationMs: answer.durationMs })
          latencies.push(answer.durationMs)
          const ok = (!step.must || step.must.test(reply.ja)) && (!step.mustNot || !step.mustNot.test(reply.ja))
          const noteOk = !step.noteMust || step.noteMust.test(reply.note ?? "")
          checked++
          if (ok && noteOk) passed++
          say(`    建议：${reply.ja}  ${ok && noteOk ? "通过" : "不符"}  (${(answer.durationMs / 1000).toFixed(1)} s)\n    中文：${reply.zh}${reply.note ? `\n    提示：${reply.note}` : ""}${reply.long ? "\n    (偏长)" : ""}`)
          turns.push({ speaker: "other", text: step.other, replyJa: reply.ja })
          if (step.userSays) say(`    用户实际说：${step.userSays}`)
          turns.push({ speaker: "me", spoken: true, text: step.userSays ?? reply.ja })
        } catch (error) {
          failures++
          say(`    失败：${error instanceof Error ? error.message : error}`)
          break
        }
      }
    }
  }
  const sorted = [...latencies].sort((x, y) => x - y)
  const at = (q: number) => ((sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0) / 1000).toFixed(2)
  console.log(`\n[${model ?? "default model"} thinking=${thinking ?? "default(off)"} difficulty=${difficulty}] 回复 ${sorted.length} 次，p50 ${at(0.5)} s，p95 ${at(0.95)} s，符合期望 ${passed}/${checked}，失败 ${failures}`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
