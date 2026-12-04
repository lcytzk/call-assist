// Uploads a run's audio.wav to the app's cloud recognisers (paid). A result that is already on disk is never uploaded again.
//   ../apps/api/node_modules/.bin/tsx cloud.mts [--batch-only] [--skip qwen,...] data/results/<run> [...]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { runBench } from "../apps/api/src/bench.ts"
import { EnvFileSecrets } from "../apps/api/src/secrets.ts"
import { utteranceCall, wavOf } from "../apps/api/src/stt/batch/index.ts"
import { startProvider } from "../apps/api/src/stt/registry.ts"
import type { ProviderId, SttEvent } from "../apps/api/src/stt/types.ts"
import { readWavAt16k } from "../apps/api/src/wav-read.ts"

const REALTIME: ProviderId[] = ["elevenlabs", "qwen", "qwen-livetranslate"]
const BATCH: ProviderId[] = ["elevenlabs", "qwen"]
const TAIL_SECONDS = 2.5

const file = new EnvFileSecrets(resolve(import.meta.dirname, "..", ".env.local"))
// no `remember`: the benchmark must not write to the app's key file
const secrets = { get: (name: string) => file.get(name) }
const scrub = (json: string) =>
  ["ELEVENLABS_API_KEY", "DASHSCOPE_API_KEY"].reduce((out, name) => {
    const key = secrets.get(name)
    return key ? out.replaceAll(key, "<key>") : out
  }, json)
const save = (path: string, value: unknown) => writeFileSync(path, scrub(JSON.stringify(value, null, 2)))

async function realtime(id: ProviderId, samples: Int16Array, out: string) {
  const events: SttEvent[] = []
  let startedAt: number | undefined
  const result = await runBench(
    { name: "audio.wav", samples },
    {
      speed: 1,
      tailSeconds: TAIL_SECONDS,
      start: (emit) => {
        const stream = startProvider(id, { sampleRate: 16000, language: "ja", keyterms: [] }, (event) => (events.push(event), emit(event)), secrets)
        return (
          stream && {
            push: (pcm: Int16Array) => {
              startedAt ??= Date.now()
              stream.push(pcm)
            },
            stop: () => stream.stop(),
            get reconnects() {
              return stream.reconnects
            },
          }
        )
      },
    },
  )
  if (!result) throw new Error(`${id}: no key`)
  save(out, { id, uploadedSeconds: samples.length / 16000 + TAIL_SECONDS, startedAt, result, events })
  console.log(`realtime ${id}: ${result.finals} finals, ${result.reconnects} reconnects, ${result.errors.length} errors`)
}

async function batch(id: ProviderId, samples: Int16Array, segments: { start_sample: number; end_sample: number }[], out: string) {
  const call = utteranceCall(id, secrets, { keyterms: [], translate: false })
  if (!call) throw new Error(`${id}: no key`)
  const rows: { audioSeconds: number; ms: number; text: string; error?: string }[] = []
  for (const segment of segments) {
    const pcm = samples.slice(segment.start_sample, segment.end_sample)
    const started = performance.now()
    let text = ""
    let error: string | undefined
    let fatal = false
    try {
      text = (await call(wavOf(pcm))).text
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught)
      // an overdue account is a plain 400 that the adapter does not mark fatal
      fatal = Boolean((caught as { fatal?: boolean }).fatal) || /overdue|good standing|Arrearage/i.test(error)
    }
    rows.push({ audioSeconds: pcm.length / 16000, ms: performance.now() - started, text, error })
    save(out, { id, rows })
    if (fatal) break
  }
  console.log(`batch ${id}: ${rows.length}/${segments.length} segments, ${rows.filter((row) => row.error).length} errors`)
}

const args = process.argv.slice(2)
const batchOnly = args[0] === "--batch-only" && Boolean(args.shift())
const skipped = args[0] === "--skip" ? args.splice(0, 2)[1].split(",") : []
const wanted = (id: ProviderId) => !skipped.includes(id)

for (const run of args) {
  const samples = readWavAt16k(join(run, "audio.wav"))
  const segments = JSON.parse(readFileSync(join(run, "segments.json"), "utf8"))
  const folder = join(run, "cloud")
  mkdirSync(folder, { recursive: true })
  console.log(run)
  for (const id of BATCH.filter(wanted)) {
    const out = join(folder, `batch-${id}.json`)
    if (!existsSync(out)) await batch(id, samples, segments, out)
  }
  for (const id of batchOnly ? [] : REALTIME.filter(wanted)) {
    const out = join(folder, `realtime-${id}.json`)
    if (!existsSync(out)) await realtime(id, samples, out)
  }
}
process.exit(0)
