// Drives the real backend against a fake adb and a fake scrcpy socket: warm start, begin, phone drops, phone returns.
// Run from apps/api: node scripts/fake-phone-e2e.cjs
const net = require("net"), fs = require("fs"), { spawn } = require("child_process")
const WebSocket = require("ws")
const fake = fs.mkdtempSync("/tmp/ca-fake-phone-")
fs.copyFileSync(__dirname + "/fake-phone/adb", fake + "/adb"); fs.chmodSync(fake + "/adb", 0o755)
fs.writeFileSync(fake + "/scrcpy", "#!/bin/sh\necho scrcpy 5.0.1\n"); fs.chmodSync(fake + "/scrcpy", 0o755)
fs.writeFileSync(fake + "/scrcpy-server", "jar")
process.env.FAKE_PHONE_DIR = fake
const sessionsDir = fs.mkdtempSync("/tmp/ca-e2e-")
const state = (s) => fs.writeFileSync(fake + "/state", s)
const t0 = Date.now(); const log = (...a) => console.log(String(Date.now() - t0).padStart(6), ...a)
state("device"); fs.writeFileSync(fake + "/adb.log", "")

const sockets = new Set(); let phase = 0
const scrcpy = net.createServer((sock) => {
  if (fs.readFileSync(fake + "/state", "utf8").trim() !== "device") return sock.destroy()
  sockets.add(sock); sock.on("close", () => sockets.delete(sock)); sock.on("error", () => {})
  sock.write(Buffer.from([0, 0, 0x72, 0x61, 0x77].slice(0, 1))); sock.write(Buffer.from([0, 0x72, 0x61, 0x77]))
  let i = 0
  const timer = setInterval(() => {
    const b = Buffer.alloc(960 * 4)
    for (let k = 0; k < 960; k++) { const v = Math.round(Math.sin(2 * Math.PI * 300 * (i * 960 + k) / 48000) * 330); b.writeInt16LE(v, k * 4); b.writeInt16LE(v, k * 4 + 2) }
    i++; if (!sock.destroyed) sock.write(b)
  }, 20)
  sock.on("close", () => clearInterval(timer))
})
setInterval(() => { if (fs.readFileSync(fake + "/state", "utf8").trim() !== "device") for (const s of sockets) s.destroy() }, 50)

scrcpy.listen(0, "127.0.0.1", async () => {
  fs.writeFileSync(fake + "/port", String(scrcpy.address().port))
  const apiPort = 5190
  const api = spawn("npx", ["tsx", "src/index.ts"], { cwd: __dirname + "/..", env: { ...process.env, PORT: String(apiPort), ADB_PATH: fake + "/adb", SCRCPY_PATH: fake + "/scrcpy", SCRCPY_SERVER_PATH: fake + "/scrcpy-server", SESSIONS_DIR: sessionsDir }, stdio: ["ignore", "pipe", "pipe"] })
  api.stdout.on("data", (d) => process.stdout.write("   [api] " + d)); api.stderr.on("data", (d) => process.stderr.write("   [api!] " + d))
  await new Promise((r) => setTimeout(r, 3500))

  const ws = new WebSocket(`ws://127.0.0.1:${apiPort}/api/stream?source=android-media-dup&serial=S1`, { headers: { Origin: `http://127.0.0.1:${apiPort}` } })
  let frames = 0, lastFrames = 0
  ws.on("message", (data, bin) => {
    if (bin) return void frames++
    const m = JSON.parse(data.toString())
    if (m.type === "status") log("status", m.state, m.recording ? "rec" : "", m.reason ?? "")
    else if (m.type === "error") log("ERROR", m.message)
    else if (m.type === "stats" && m.reconnects) log("stats reconnects=", m.reconnects)
    else if (m.type === "recorded") { log("recorded", m.session.id, m.session.durationSec, "s reconnects", m.session.reconnects); finish() }
  })
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  await new Promise((r) => ws.on("open", r))
  await wait(2500)
  log("begin (warm)"); ws.send("begin")
  await wait(1500); log("frames so far", frames); lastFrames = frames
  log(">>> phone goes offline (adb dropped)"); state("offline")
  await wait(3000); log("frames during outage", frames - lastFrames)
  log(">>> phone comes back"); state("device"); lastFrames = frames
  await wait(3500); log("frames after return", frames - lastFrames)
  log(">>> phone vanishes entirely and returns"); state("absent"); await wait(1500); state("device"); lastFrames = frames
  await wait(3000); log("frames after 2nd return", frames - lastFrames)
  ws.send("stop")
  async function finish() {
    ws.close(); api.kill("SIGTERM"); scrcpy.close()
    const calls = fs.readFileSync(fake + "/adb.log", "utf8")
    log("adb forward removals:", (calls.match(/forward --remove/g) || []).length, " forwards:", (calls.match(/forward tcp:0/g) || []).length, " pkill:", (calls.match(/pkill/g) || []).length, " push:", (calls.match(/ push /g) || []).length)
    process.exit(0)
  }
})
