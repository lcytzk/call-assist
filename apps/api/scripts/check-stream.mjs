// Usage: node scripts/check-stream.mjs <port> [source] [seconds]. Counts what the backend streams; never plays audio.
import WebSocket from "ws"

const [port, source = "test-tone", secondsArg = "3"] = process.argv.slice(2)
const seconds = Number(secondsArg)
const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream?source=${source}`)

let bytes = 0
let frames = 0
let peak = 0
let silentFrames = 0
let toneFrames = 0
const messages = []

ws.on("message", (data, isBinary) => {
  if (!isBinary) return messages.push(JSON.parse(data.toString()))
  bytes += data.length
  frames++
  const samples = new Int16Array(data.buffer, data.byteOffset, data.length / 2)
  let framePeak = 0
  for (const sample of samples) framePeak = Math.max(framePeak, Math.abs(sample))
  peak = Math.max(peak, framePeak)
  framePeak === 0 ? silentFrames++ : toneFrames++
})
ws.on("open", () => setTimeout(() => ws.send("stop"), seconds * 1000))
ws.on("close", () => {
  const sampleRate = bytes / 2 / seconds
  const statuses = messages.filter((m) => m.type === "status").map((m) => `${m.state}${m.reason ? `(${m.reason})` : ""}`)
  console.log(JSON.stringify({ seconds, bytes, frames, bytesPerFrame: bytes / frames, impliedSampleRate: Math.round(sampleRate), peak, silentFrames, toneFrames, statuses, stats: messages.filter((m) => m.type === "stats").length, errors: messages.filter((m) => m.type === "error") }, null, 1))
  const ok = Math.abs(sampleRate - 48000) / 48000 < 0.05 && bytes / frames === 1920
  console.log(ok ? "PASS" : "FAIL")
  process.exit(ok ? 0 : 1)
})
ws.on("error", (error) => { console.error("ws error", error.message); process.exit(2) })
