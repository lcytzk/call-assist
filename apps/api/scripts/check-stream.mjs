// Usage: node scripts/check-stream.mjs <port> [source] [seconds] [serial]
// Opens the page's link, waits until the capture is warm, begins, and reports levels and
// time-to-first-frame. Never plays audio. With source test-tone it needs no phone.
import WebSocket from "ws"

const [port, source = "test-tone", secondsArg = "3", serial = ""] = process.argv.slice(2)
const seconds = Number(secondsArg)
const query = new URLSearchParams({ source, agc: process.env.AGC ?? "1" })
if (serial) query.set("serial", serial)
const mode = process.env.MODE ?? "warm" // warm: begin after "streaming"; cold: record=1 at connect
if (mode === "cold") query.set("record", "1")
const ws = new WebSocket(`ws://127.0.0.1:${port}/api/stream?${query}`, { headers: { Origin: `http://127.0.0.1:${port}` } })

let bytes = 0
let frames = 0
let peak = 0
let beganAt
let firstFrameMs
const openedAt = performance.now()
let warmAfterMs
const messages = []
const levels = []

ws.on("message", (data, isBinary) => {
  if (!isBinary) {
    const message = JSON.parse(data.toString())
    if (message.type === "levels") levels.push(message)
    else messages.push(message)
    if (message.type === "status" && message.state === "streaming" && mode === "warm" && beganAt === undefined) {
      warmAfterMs = Math.round(performance.now() - openedAt)
      setTimeout(() => {
        beganAt = performance.now()
        ws.send("begin")
        setTimeout(() => ws.send("stop"), seconds * 1000)
      }, Number(process.env.WARM_WAIT_MS ?? 1500))
    }
    if (message.type === "recorded") finish(message.session)
    return
  }
  if (firstFrameMs === undefined) firstFrameMs = Math.round(performance.now() - (mode === "cold" ? openedAt : (beganAt ?? openedAt)))
  bytes += data.length
  frames++
  const samples = new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length))
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
})
if (mode === "cold") ws.on("open", () => setTimeout(() => ws.send("stop"), seconds * 1000))

function finish(session) {
  const rawRms = levels.map((l) => l.rawRmsDb)
  const outRms = levels.map((l) => l.outRmsDb)
  const stat = (values) => (values.length ? { min: Math.min(...values).toFixed(1), max: Math.max(...values).toFixed(1) } : null)
  console.log(
    JSON.stringify(
      {
        mode,
        warmAfterMs,
        firstFrameMs,
        bytes,
        frames,
        bytesPerFrame: bytes / Math.max(1, frames),
        peakOut: peak,
        rawRmsDb: stat(rawRms),
        outRmsDb: stat(outRms),
        gainDb: stat(levels.map((l) => l.gainDb)),
        speakingLevels: levels.filter((l) => l.speaking).length + "/" + levels.length,
        statuses: messages.filter((m) => m.type === "status").map((m) => `${m.state}${m.recording ? "+rec" : ""}${m.reason ? `(${m.reason})` : ""}`),
        errors: messages.filter((m) => m.type === "error"),
        session,
      },
      null,
      1,
    ),
  )
  ws.close()
}
ws.on("close", () => process.exit(0))
ws.on("error", (error) => {
  console.error("ws error", error.message)
  process.exit(2)
})
