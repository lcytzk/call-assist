/**
 * Streams WAV files through the configured speech recognisers at real-time speed and reports,
 * per provider, 出字 / 定稿 latency against our own speech boundaries, CER (and kana CER) against
 * a reference, reconnects and errors.
 *
 *   pnpm --filter api bench -- <a.wav> [b.wav ...]            reference: <name>.ref.txt next to the wav, one line per utterance
 *   pnpm --filter api bench -- --dir <folder>                  every *.wav in it
 *   pnpm --filter api bench -- --session <id|path>             data/sessions/<id>/audio.wav (ref.txt in that folder if any)
 *   options: --providers qwen-livetranslate,elevenlabs,qwen,soniox  --speed 1  --tail 2.5  --keyterms a,b  --topic text  --out result.json  --env path
 *   a reference may also be a .json array of strings: --ref lines.json (applies to every input)
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { type BenchResult, formatTable, runBench } from "../src/bench.ts"
import { initAnalyzer } from "../src/kana/index.ts"
import { EnvFileSecrets } from "../src/secrets.ts"
import { PROVIDERS, providerStatuses, startProvider } from "../src/stt/registry.ts"
import { isProviderId, type ProviderId } from "../src/stt/types.ts"
import { readWavAt16k } from "../src/wav-read.ts"

const appRoot = resolve(import.meta.dirname, "..", "..", "..")

function parseArgs(argv: string[]) {
  const wavs: string[] = []
  const flags = new Map<string, string>()
  const sessions: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--") continue
    if (arg === "--session") sessions.push(argv[++i])
    else if (arg.startsWith("--")) flags.set(arg.slice(2), argv[++i] ?? "")
    else wavs.push(arg)
  }
  return { wavs, flags, sessions }
}

function readReference(path: string): string[] | undefined {
  if (!existsSync(path)) return undefined
  const text = readFileSync(path, "utf8")
  if (path.endsWith(".json")) {
    const parsed = JSON.parse(text) as (string | { text: string })[]
    return parsed.map((item) => (typeof item === "string" ? item : item.text))
  }
  return text.split(/\r?\n/).filter((line) => line.trim())
}

async function main() {
  const { wavs, flags, sessions } = parseArgs(process.argv.slice(2))
  const files = [...wavs]
  const references = new Map<string, string[] | undefined>()
  const dir = flags.get("dir")
  if (dir) for (const name of readdirSync(dir).filter((entry) => entry.endsWith(".wav")).sort()) files.push(join(dir, name))
  const sessionsRoot = process.env.SESSIONS_DIR ?? join(appRoot, "data", "sessions")
  for (const session of sessions) {
    const folder = existsSync(session) ? session : join(sessionsRoot, session)
    files.push(join(folder, "audio.wav"))
    references.set(join(folder, "audio.wav"), readReference(join(folder, "ref.txt")))
  }
  if (!files.length) throw new Error("给一个 WAV 文件、--dir 或 --session")

  const sharedReference = flags.get("ref") ? readReference(flags.get("ref")!) : undefined
  const secrets = new EnvFileSecrets(flags.get("env") ?? join(appRoot, ".env.local"))
  const statuses = providerStatuses(secrets)
  const wanted = (flags.get("providers") ?? statuses.filter((status) => status.configured).map((status) => status.id).join(",")).split(",").filter(Boolean)
  const ids = wanted.filter(isProviderId) as ProviderId[]
  for (const status of statuses) if (!status.configured) console.log(`${status.label}: 未配置（${status.keyName}）`)
  if (!ids.length) throw new Error("没有配置任何识别服务：把 key 写进 .env.local")

  const speed = Number(flags.get("speed") ?? 1)
  const tailSeconds = Number(flags.get("tail") ?? 2.5)
  const keyterms = (flags.get("keyterms") ?? "").split(/[,，\n]/).map((term) => term.trim()).filter(Boolean)
  initAnalyzer()

  const rows: { provider: string; result: BenchResult }[] = []
  for (const file of files) {
    const samples = readWavAt16k(file)
    const reference = sharedReference ?? references.get(file) ?? readReference(file.replace(/\.wav$/, ".ref.txt"))
    for (const id of ids) {
      console.log(`${PROVIDERS[id].label} <- ${basename(file)} (${(samples.length / 16000).toFixed(1)} s, x${speed})`)
      const result = await runBench(
        { name: `${basename(dirname(file)) === "." ? "" : basename(dirname(file)) + "/"}${basename(file)}`, samples, reference },
        { speed, tailSeconds, start: (emit) => startProvider(id, { sampleRate: 16000, language: "ja", keyterms, topic: flags.get("topic") }, emit, secrets) },
      )
      if (result) rows.push({ provider: id, result })
    }
  }

  console.log(`\n${formatTable(rows)}\n`)
  if (speed !== 1) console.log("注意：速度不是 1 时，延迟是按压缩后的时间算的，只能互相比较，不是真实延迟。")
  const json = JSON.stringify({ speed, tailSeconds, rows }, null, 2)
  const out = flags.get("out")
  if (out) writeFileSync(out, json)
  else console.log(json)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
