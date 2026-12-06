import { serve } from "@hono/node-server"
import { serveStatic } from "@hono/node-server/serve-static"
import { Hono } from "hono"
import { streamSSE } from "hono/streaming"
import type { IncomingMessage } from "node:http"
import { join } from "node:path"
import { type RawData, WebSocketServer } from "ws"
import { DeviceWatcher } from "./device-watcher.ts"
import { isAllowedOrigin } from "./origin.ts"
import { sessionRoutes } from "./session-routes.ts"
import { SessionStore } from "./session-store.ts"
import { initAnalyzer } from "./kana/index.ts"
import { SessionManager, parseBeginConfig, refusesTakeover } from "./sessions.ts"
import { checkKey } from "./key-check.ts"
import { EnvFileSecrets, SecretInputError, WRITABLE_SECRET_NAMES, saveSecret } from "./secrets.ts"
import { GpuGate } from "./gpu-gate.ts"
import { localAsrCommand, LocalAsrEngine } from "./local-asr/engine.ts"
import { localAsrPages } from "./local-asr/routes.ts"
import { localMtCommand, LocalMtEngine } from "./local-mt/engine.ts"
import { localMtPages } from "./local-mt/routes.ts"
import { localTtsCommand, LocalTtsEngine } from "./local-tts/engine.ts"
import { CallInjector } from "./speak/injector.ts"
import { createOpusFramer } from "./speak/opus-framing.ts"
import { AfplayPlayer } from "./speak/mac-player.ts"
import { speakRoutes } from "./speak/routes.ts"
import { SpeakService } from "./speak/service.ts"
import { helperPath, runHelper } from "./mac/helper.ts"
import { macRoutes } from "./mac/routes.ts"
import { VirtualMic } from "./mac/virtual-mic.ts"
import { replyRoutes } from "./reply/service.ts"
import { providerStatuses } from "./stt/registry.ts"
import { readingOf } from "./stt-session.ts"
import { locateAdb, locateScrcpy } from "./tools.ts"
import { type DevicesResponse, type DevicesStatus, isSourceId } from "./types.ts"

const store = new SessionStore(process.env.SESSIONS_DIR ?? join(import.meta.dirname, "..", "..", "..", "data", "sessions"))
const recovered = store.recoverUnfinished()
if (recovered > 0) console.log(`recovered ${recovered} unfinished recording(s)`)

let watcher: DeviceWatcher | undefined
const watcherReady = (async () => {
  const { adb } = await locateAdb()
  if (adb && !watcher) {
    watcher = new DeviceWatcher(adb)
    watcher.start()
  }
  return watcher
})()

const deviceStates = {
  stateOf: (serial: string) => watcher?.stateOf(serial),
  onChange: (listener: () => void) => watcher?.onChange(listener) ?? (() => {}),
}

const appRoot = join(import.meta.dirname, "..", "..", "..")
const envFilePath = process.env.CALL_ASSIST_ENV_FILE ?? join(appRoot, ".env.local")
const secrets = new EnvFileSecrets(envFilePath)
initAnalyzer()
const gpuGate = new GpuGate()
const localAsr = new LocalAsrEngine(localAsrCommand(appRoot), { gate: gpuGate })
const localMt = new LocalMtEngine(localMtCommand(appRoot), { gate: gpuGate })
const localTts = new LocalTtsEngine(localTtsCommand(appRoot))
const macTapPath = helperPath(appRoot)
const runMacTap = runHelper(appRoot)
const virtualMic = new VirtualMic({ helper: macTapPath, run: runMacTap })
const speak: SpeakService = new SpeakService({
  virtualMic,
  engine: localTts,
  injector: new CallInjector(() => speak.createTransport(), createOpusFramer(), createOpusFramer()),
  player: new AfplayPlayer(),
  adb: async () => (await locateAdb()).adb,
  devices: () => watcher?.devices() ?? [],
  injectServerPath: process.env.INJECT_SERVER_PATH ?? join(appRoot, "data", "inject", "scrcpy-server"),
})
const sessions = new SessionManager({
  store,
  devices: deviceStates,
  secrets,
  localAsr,
  gpuGate,
  macTapPath,
  micToCall: { setMode: (on, muted, serial) => void speak.setMicToCall(on, muted, serial), push: (pcm) => speak.pushMic(pcm) },
})
const app = new Hono()

app.use("/api/*", async (c, next) => {
  if (!isAllowedOrigin(c.req.header("origin"), c.req.header("host"), c.req.header("x-forwarded-host"))) return c.json({ error: "forbidden" }, 403)
  await next()
})

app.get("/api/health", (c) => c.json({ ok: true }))

function summarize(states: string[]): DevicesStatus {
  if (states.length === 0) return "no_device"
  if (states.includes("device")) return "ready"
  if (states.includes("unauthorized")) return "unauthorized"
  return "offline"
}

async function devicesResponse(forceFresh = false): Promise<DevicesResponse> {
  const [{ info: adbInfo, adb }, scrcpy] = await Promise.all([locateAdb(), locateScrcpy()])
  const response: DevicesResponse = { status: "adb_missing", adb: adbInfo, scrcpy: scrcpy.info, devices: [] }
  if (!adb) return response

  try {
    await watcherReady
    if (forceFresh || !watcher?.healthy) watcher?.apply(await adb.listDevices())
    response.devices = watcher?.devices() ?? (await adb.listDevices())
    response.status = summarize(response.devices.map((device) => device.state))
  } catch (error) {
    response.status = "adb_error"
    response.adb = { ...adbInfo, error: error instanceof Error ? error.message : String(error) }
  }
  return response
}

app.get("/api/devices", async (c) => c.json(await devicesResponse(c.req.query("refresh") === "1")))

app.get("/api/devices/events", (c) =>
  streamSSE(c, async (stream) => {
    await watcherReady
    let sending = Promise.resolve()
    const push = () => {
      sending = sending.then(async () => stream.writeSSE({ data: JSON.stringify(await devicesResponse()) })).catch(() => {})
    }
    const unsubscribe = watcher?.onChange(push)
    push()
    const heartbeat = setInterval(() => void stream.writeSSE({ event: "ping", data: "" }).catch(() => {}), 15_000)
    await new Promise<void>((resolve) => stream.onAbort(resolve))
    clearInterval(heartbeat)
    unsubscribe?.()
  }),
)

app.get("/api/stt/providers", (c) => c.json(providerStatuses(secrets)))

app.post("/api/secrets", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { name?: unknown; value?: unknown } | null
  try {
    saveSecret(envFilePath, body?.name, body?.value)
  } catch (error) {
    if (error instanceof SecretInputError) return c.json({ error: error.message }, 400)
    console.error("saving a secret failed:", (error as NodeJS.ErrnoException).code ?? "unknown")
    return c.json({ error: "写入 .env.local 失败" }, 500)
  }
  return c.json({ ok: true })
})

const KEY_CHECK_TIMEOUT_MS = 8000

app.post("/api/secrets/check", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null
  const name = typeof body?.name === "string" ? body.name : ""
  if (!(WRITABLE_SECRET_NAMES as readonly string[]).includes(name)) return c.json({ error: "不支持的密钥名" }, 400)
  const result = await checkKey(name, secrets.get(name), { fetch, timeoutMs: KEY_CHECK_TIMEOUT_MS })
  return c.json(result)
})

app.post("/api/kana", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { texts?: unknown } | null
  const texts = Array.isArray(body?.texts) ? body.texts.filter((text): text is string => typeof text === "string").slice(0, 50) : []
  return c.json({ readings: texts.map((text) => readingOf(text.slice(0, 2000)) ?? null) })
})

app.route("/api/reply", replyRoutes({ secrets, log: console.log }))
app.route("/api/sessions", sessionRoutes(store))
app.get("/api/local-tts", (c) => c.json(localTts.status))
app.route("/api/speak", speakRoutes(speak))
app.route("/api", macRoutes({ appRoot, run: runMacTap, virtualMic }))
app.get("/api/local-asr", (c) => c.json(localAsr.status))
const localAsrPage = localAsrPages(localAsr)
app.get("/api/local-mt", (c) => c.json(localMt.status))
const localMtPage = localMtPages(localMt)
const localPages: Record<string, typeof localAsrPage> = { "/api/local-asr/ws": localAsrPage, "/api/local-mt/ws": localMtPage }

const webDist = process.env.WEB_DIST
if (webDist) {
  app.use("/*", serveStatic({ root: webDist }))
  app.get("*", serveStatic({ path: `${webDist}/index.html` }))
}

const server = serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 8000), hostname: "127.0.0.1" })

const wss = new WebSocketServer({ noServer: true })

server.on("upgrade", (request: IncomingMessage, socket, head) => {
  const url = new URL(request.url ?? "/", "http://localhost")
  const handle = url.pathname === "/api/stream" ? handleStream : localPages[url.pathname] ? (ws: import("ws").WebSocket) => localPages[url.pathname](ws, url.searchParams.get("client") ?? "") : undefined
  if (!handle || !isAllowedOrigin(request.headers.origin, request.headers.host, request.headers["x-forwarded-host"])) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
    socket.destroy()
    return
  }
  wss.handleUpgrade(request, socket, head, (ws) => handle(ws, url))
})

/**
 * `source`, `serial`, `agc=0|1`, `record=1` (begin saving at once, with `config=<json>`). Text messages from the page:
 * `begin` or `begin:<json {topic, keyterms, provider, translate}>`, `topic:<json string>` (the topic edited during the call), `entry:<json>` (a turn or an answer of the page's), `stop` (stop saving, stay warm), `agc:1|0`, `micToCall:<json {on, muted}>` (the page's microphone into the phone call). Closing the socket ends the capture.
 */
function handleStream(ws: import("ws").WebSocket, url: URL): void {
  const source = url.searchParams.get("source") ?? ""
  // For a Mac app the "device" is its bundle id.
  const serial = url.searchParams.get("serial") || (source === "mac-app" ? url.searchParams.get("app") || undefined : undefined)
  if (!isSourceId(source)) {
    ws.send(JSON.stringify({ type: "error", message: `未知的音频来源: ${source}`, details: [] }))
    ws.close()
    return
  }

  if (refusesTakeover(sessions.busyRecording, url.searchParams.get("record") === "1")) {
    ws.send(JSON.stringify({ type: "error", message: "另一个页面正在通话中", details: [] }))
    ws.close()
    return
  }

  const send = (data: string | Buffer, binary: boolean) => {
    if (ws.readyState === ws.OPEN) ws.send(data, { binary })
  }
  const sink = {
    sendJson: (message: object) => send(JSON.stringify(message), false),
    sendPcm: (data: Buffer) => send(data, true),
    bufferedBytes: () => ws.bufferedAmount,
    close: () => ws.close(),
  }

  const linkReady = sessions.start(source, serial, sink, {
    autoGain: url.searchParams.get("agc") !== "0",
    record: url.searchParams.get("record") === "1",
    config: parseBeginConfig(url.searchParams.get("config") ?? "{}"),
  })
  ws.on("message", (raw: RawData, isBinary: boolean) => {
    if (isBinary) {
      const buf = Buffer.isBuffer(raw) ? raw : Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw)
      void linkReady.then((link) => link.pushMicPcm(buf))
      return
    }
    const text = raw.toString()
    void linkReady.then((link) => {
      if (text === "begin") link.begin()
      else if (text.startsWith("begin:")) link.begin(parseBeginConfig(text.slice("begin:".length)))
      else if (text.startsWith("topic:")) {
        try {
          const topic = JSON.parse(text.slice("topic:".length)) as unknown
          if (typeof topic === "string") link.setTopic(topic)
        } catch {
          /* a malformed message from the page is dropped */
        }
      } else if (text.startsWith("entry:")) {
        try {
          const patch = JSON.parse(text.slice("entry:".length)) as { id?: unknown }
          if (typeof patch.id === "string") link.upsertEntry(patch as { id: string })
        } catch {
          /* a malformed message from the page is dropped */
        }
      } else if (text.startsWith("micToCall:")) {
        try {
          const mode = JSON.parse(text.slice("micToCall:".length)) as { on?: unknown; muted?: unknown }
          link.setMicToCall(mode.on === true, mode.muted === true)
        } catch {
          /* a malformed message from the page is dropped */
        }
      } else if (text === "stop") void link.endRecording()
      else if (text === "agc:1" || text === "agc:0") link.setAutoGain(text === "agc:1")
    })
  })
  ws.on("close", () => {
    void linkReady.then((link) => {
      sessions.release(link)
      return link.close("client-closed")
    })
  })
}

let shuttingDown = false
function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  sessions.endAllNow()
  localAsr.killNow()
  localMt.killNow()
  speak.killNow()
  watcher?.stop()
}

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => {
    shutdown()
    process.exit(0)
  })
}
process.on("exit", shutdown)
