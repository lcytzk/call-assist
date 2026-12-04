// qwen-audio-3.1-asr-flash-streaming, which the app has no adapter for. Paid; results on disk are not redone.
//   ../apps/api/node_modules/.bin/tsx cloud_audio31.mts data/results/<run> [...]
// https://help.aliyun.com/zh/model-studio/qwen-audio-asr-streaming-websocket-api
// Its batch sibling was dropped: 11-15 s median per segment from here.
// The docs give workspace hosts ({WorkspaceId}.<region>.maas.aliyuncs.com); the older shared hosts need no workspace id.
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join, resolve } from "node:path"
import { runBench } from "../apps/api/src/bench.ts"
import { EnvFileSecrets } from "../apps/api/src/secrets.ts"
import type { SttEvent, SttStream } from "../apps/api/src/stt/types.ts"
import { readWavAt16k } from "../apps/api/src/wav-read.ts"

const WebSocket = createRequire(resolve(import.meta.dirname, "..", "apps", "api", "package.json"))("ws")
const secrets = new EnvFileSecrets(resolve(import.meta.dirname, "..", ".env.local"))
const apiKey = secrets.get("DASHSCOPE_API_KEY")!
const host = secrets.get("DASHSCOPE_REGION") === "cn" ? "dashscope.aliyuncs.com" : "dashscope-intl.aliyuncs.com"
const TAIL_SECONDS = 2.5
const SEND_SAMPLES = 1600

const save = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value, null, 2).replaceAll(apiKey, "<key>"))

function streamingClient(emit: (event: SttEvent) => void): SttStream {
  const taskId = randomUUID()
  const ws = new WebSocket(`wss://${host}/api-ws/v1/inference`, { headers: { Authorization: `Bearer ${apiKey}` } })
  const header = (action: string) => ({ action, task_id: taskId, streaming: "duplex" })
  const queued: Buffer[] = []
  let pending: number[] = []
  let started = false
  let done: () => void
  const finished = new Promise<void>((resolveDone) => (done = resolveDone))
  const fail = (message: string) => {
    emit({ type: "error", message, fatal: true, receivedAt: Date.now() })
    done()
  }
  const send = () => {
    if (!pending.length) return
    const chunk = Buffer.from(Int16Array.from(pending).buffer)
    pending = []
    if (started && ws.readyState === WebSocket.OPEN) ws.send(chunk)
    else queued.push(chunk)
  }
  ws.on("open", () =>
    ws.send(
      JSON.stringify({
        header: header("run-task"),
        payload: { task_group: "audio", task: "asr", function: "recognition", model: "qwen-audio-3.1-asr-flash-streaming", input: {}, parameters: { format: "pcm", sample_rate: 16000, language_hints: ["ja"] } },
      }),
    ),
  )
  ws.on("message", (data: Buffer) => {
    const message = JSON.parse(data.toString())
    const event = message.header?.event
    if (event === "task-started") {
      started = true
      for (const chunk of queued.splice(0)) ws.send(chunk)
    } else if (event === "result-generated") {
      const sentence = message.payload?.output?.sentence
      if (!sentence?.text || sentence.heartbeat) return
      const receivedAt = Date.now()
      if (sentence.sentence_end) emit({ type: "final", segmentId: sentence.sentence_id, text: sentence.text, startMs: sentence.begin_time, endMs: sentence.end_time, timing: "provider", receivedAt })
      else emit({ type: "partial", text: sentence.text, startMs: sentence.begin_time, receivedAt })
    } else if (event === "task-finished") done()
    else if (event === "task-failed") fail(`${message.header.error_code}: ${message.header.error_message}`)
  })
  ws.on("unexpected-response", (_request: unknown, response: { statusCode: number }) => fail(`handshake HTTP ${response.statusCode}`))
  ws.on("error", (error: Error) => fail(error.message))
  ws.on("close", () => done())
  return {
    reconnects: 0,
    push(pcm) {
      for (const sample of pcm) pending.push(sample)
      if (pending.length >= SEND_SAMPLES) send()
    },
    async stop() {
      send()
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ header: header("finish-task"), payload: { input: {} } }))
      await Promise.race([finished, new Promise((resolveWait) => setTimeout(resolveWait, 15_000))])
      ws.close()
    },
  }
}

const runs = process.argv.slice(2)
for (const run of runs) {
  const out = join(run, "cloud", "realtime-qwen-audio-3.1.json")
  if (existsSync(out)) continue
  mkdirSync(join(run, "cloud"), { recursive: true })
  const samples = readWavAt16k(join(run, "audio.wav"))
  const events: SttEvent[] = []
  let startedAt: number | undefined
  const result = (await runBench(
    { name: "audio.wav", samples },
    {
      speed: 1,
      tailSeconds: TAIL_SECONDS,
      start: (emit) => {
        const stream = streamingClient((event) => (events.push(event), emit(event)))
        return {
          reconnects: 0,
          stop: () => stream.stop(),
          push: (pcm) => {
            startedAt ??= Date.now()
            stream.push(pcm)
          },
        }
      },
    },
  ))!
  save(out, { id: "qwen-audio-3.1", uploadedSeconds: samples.length / 16000 + TAIL_SECONDS, startedAt, result, events })
  console.log(`${run} streaming 3.1: ${result.finals} finals, errors ${result.errors.join("; ") || 0}`)
  if (result.errors.length) break
}
process.exit(0)
