/**
 * Runs the same five realistic prompts (topic + earlier turns + a line or terse Chinese) N times
 * against DeepSeek and prints p50/p95 latency and the replies, so the models can be compared.
 *
 *   pnpm --filter api reply-bench -- [--runs 5] [--model deepseek-flash] [--env path]
 */
import { join, resolve } from "node:path"
import { finalizeAnswer } from "../src/reply/answer.ts"
import { callDeepSeek } from "../src/reply/deepseek.ts"
import { buildReplyRequest, type ReplyInput } from "../src/reply/prompt.ts"
import { EnvFileSecrets } from "../src/secrets.ts"
import { initAnalyzer } from "../src/kana/index.ts"

const TOPIC = "想预约明天晚上 7 点 2 个人，问需不需要订金，有没有包间。我姓李。"

export const BENCH_INPUTS: { label: string; input: ReplyInput }[] = [
  { label: "对方问人数", input: { topic: TOPIC, turns: [], target: { kind: "other", text: "お電話ありがとうございます。何名様でしょうか。" } } },
  { label: "对方给了别的时间", input: { topic: TOPIC, turns: [{ speaker: "other", text: "何名様でしょうか", replyJa: "ふたりです。" }], target: { kind: "other", text: "十七時半からでしたらお席がございますが、いかがでしょうか。" } } },
  { label: "包间?", input: { topic: TOPIC, turns: [{ speaker: "other", text: "かしこまりました。ほかにご要望はございますか。", replyJa: "" }], target: { kind: "intent", text: "包间?" } } },
  { label: "晚10分", input: { topic: TOPIC, turns: [{ speaker: "other", text: "では、明日の十九時にお二人でお待ちしております。", replyJa: "はい、おねがいします。" }], notes: [], target: { kind: "intent", text: "晚10分" } } },
  { label: "2人 7点", input: { topic: TOPIC, turns: [{ speaker: "other", text: "ご予約でしょうか。", replyJa: "はい、そうです。" }, { speaker: "other", text: "ご希望の日時とお人数をお願いします。" }], target: { kind: "intent", text: "2人 7点" } } },
]

function percentile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== "--")
  const flag = (name: string) => args[args.indexOf(`--${name}`) + 1]
  const runs = Number(args.includes("--runs") ? flag("runs") : 5)
  const secrets = new EnvFileSecrets(args.includes("--env") ? flag("env") : join(resolve(import.meta.dirname, "..", "..", ".."), ".env.local"))
  const apiKey = secrets.get("DEEPSEEK_API_KEY")
  if (!apiKey) throw new Error("DeepSeek 未配置：在 .env.local 里填 DEEPSEEK_API_KEY")
  const model = args.includes("--model") ? flag("model") : secrets.get("DEEPSEEK_MODEL")
  initAnalyzer()

  const latencies: number[] = []
  let failures = 0
  for (const { label, input } of BENCH_INPUTS) {
    console.log(`\n== ${label}`)
    for (let run = 0; run < runs; run++) {
      try {
        const answer = await callDeepSeek(buildReplyRequest(input), { apiKey, model, url: secrets.get("DEEPSEEK_URL") })
        const { reply, their_zh } = finalizeAnswer(answer.text, { model: answer.model, durationMs: answer.durationMs })
        latencies.push(answer.durationMs)
        console.log(`${(answer.durationMs / 1000).toFixed(1)} s  ${reply.reading.kana}  | ${reply.ja} | ${reply.zh}${their_zh ? ` | 对方：${their_zh}` : ""}${reply.intent ? ` | ${reply.intent}` : ""}${reply.long ? " | 偏长" : ""}`)
      } catch (error) {
        failures++
        console.log(`失败：${error instanceof Error ? error.message : error}`)
      }
    }
  }
  if (latencies.length) console.log(`\n${model ?? "default model"}: n=${latencies.length} p50 ${(percentile(latencies, 0.5) / 1000).toFixed(2)} s, p95 ${(percentile(latencies, 0.95) / 1000).toFixed(2)} s, ${failures} failed`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
