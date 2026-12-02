import { segmentLatency, speechSpansOfFrames } from "./utterance-metrics.ts"
import { characterErrorRate, kanaErrorRate, type ErrorRate } from "./text-metrics.ts"
import type { SttEvent, SttStream } from "./stt/types.ts"

const FRAME_SAMPLES = 320 // 20 ms at 16 kHz
const FRAME_SECONDS = 0.02

export interface BenchInput {
  name: string
  samples: Int16Array
  /** One line per utterance. */
  reference?: string[]
}

export interface BenchOptions {
  /** 1 streams in real time, 4 four times faster. */
  speed: number
  /** Silence streamed after the audio so the last utterance can end. */
  tailSeconds: number
  /** Starts the provider; the stream's events go to `emit`. */
  start(emit: (event: SttEvent) => void): SttStream | undefined
}

export interface Percentiles {
  count: number
  p50?: number
  p90?: number
}

export interface BenchResult {
  input: string
  seconds: number
  speechSpans: number
  finals: number
  firstPartialMs: Percentiles
  finalMs: Percentiles
  cer?: ErrorRate
  kanaCer?: ErrorRate
  reconnects: number
  errors: string[]
  transcript: string[]
  /** The provider's own Chinese per segment, for providers that translate. */
  translations?: string[]
}

export function percentiles(values: number[]): Percentiles {
  if (!values.length) return { count: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
  return { count: values.length, p50: Math.round(at(0.5)), p90: Math.round(at(0.9)) }
}

function frameLevels(samples: Int16Array): number[] {
  const levels: number[] = []
  for (let offset = 0; offset + FRAME_SAMPLES <= samples.length; offset += FRAME_SAMPLES) {
    let sum = 0
    for (let i = 0; i < FRAME_SAMPLES; i++) sum += (samples[offset + i] / 32768) ** 2
    levels.push(sum === 0 ? -120 : Math.max(-120, 10 * Math.log10(sum / FRAME_SAMPLES)))
  }
  return levels
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function runBench(input: BenchInput, options: BenchOptions): Promise<BenchResult | undefined> {
  const events: SttEvent[] = []
  const stream = options.start((event) => events.push(event))
  if (!stream) return undefined

  const padded = new Int16Array(input.samples.length + Math.round(options.tailSeconds * 16000))
  padded.set(input.samples)
  const frames = Math.floor(padded.length / FRAME_SAMPLES)
  const startedAt = Date.now()
  for (let frame = 0; frame < frames; frame++) {
    const due = startedAt + (frame * FRAME_SECONDS * 1000) / options.speed
    const wait = due - Date.now()
    if (wait > 1) await sleep(wait)
    stream.push(padded.subarray(frame * FRAME_SAMPLES, (frame + 1) * FRAME_SAMPLES))
  }
  await stream.stop()

  const spans = speechSpansOfFrames(frameLevels(input.samples), FRAME_SECONDS).map((span) => ({
    onsetAt: startedAt + span.onsetMs / options.speed,
    endAt: startedAt + span.endMs / options.speed,
  }))

  const firstPartials: number[] = []
  const finals: number[] = []
  const texts: string[] = []
  const translations = new Map<number, string>()
  let cycleFirstPartialAt: number | undefined
  for (const event of events) {
    if (event.type === "partial") cycleFirstPartialAt ??= event.receivedAt
    if (event.type === "translation") translations.set(event.segmentId, event.text)
    if (event.type !== "final") continue
    const latency = segmentLatency(cycleFirstPartialAt, event.receivedAt, spans)
    cycleFirstPartialAt = undefined
    // latencies are wall-clock; at a higher speed the audio is compressed, so they stay comparable only at speed 1
    if (latency.firstPartialMs !== undefined) firstPartials.push(latency.firstPartialMs)
    if (latency.finalMs !== undefined) finals.push(latency.finalMs)
    texts.push(event.text)
  }

  const transcript = texts.join("")
  const reference = input.reference?.join("")
  return {
    input: input.name,
    seconds: input.samples.length / 16000,
    speechSpans: spans.length,
    finals: texts.length,
    firstPartialMs: percentiles(firstPartials),
    finalMs: percentiles(finals),
    cer: reference === undefined ? undefined : characterErrorRate(reference, transcript),
    kanaCer: reference === undefined ? undefined : kanaErrorRate(reference, transcript),
    reconnects: stream.reconnects,
    errors: events.filter((event): event is Extract<SttEvent, { type: "error" }> => event.type === "error").map((event) => event.message),
    transcript: texts,
    ...(translations.size ? { translations: [...translations.entries()].sort(([a], [b]) => a - b).map(([, text]) => text) } : {}),
  }
}

export function formatTable(rows: { provider: string; result: BenchResult }[]): string {
  const header = ["provider", "input", "出字 p50/p90 ms", "定稿 p50/p90 ms", "finals/speech", "CER", "假名CER", "重连", "错误"]
  const pair = (value: Percentiles) => (value.count ? `${value.p50}/${value.p90}` : "—")
  const percent = (value?: ErrorRate) => (value ? `${(value.rate * 100).toFixed(1)}%` : "—")
  const body = rows.map(({ provider, result }) => [provider, result.input, pair(result.firstPartialMs), pair(result.finalMs), `${result.finals}/${result.speechSpans}`, percent(result.cer), percent(result.kanaCer), String(result.reconnects), String(result.errors.length)])
  const widths = header.map((title, column) => Math.max(...[title, ...body.map((row) => row[column])].map((cell) => [...cell].length)))
  const line = (cells: string[]) => cells.map((cell, column) => cell + " ".repeat(widths[column] - [...cell].length)).join("  ")
  return [line(header), line(widths.map((width) => "-".repeat(width))), ...body.map(line)].join("\n")
}
