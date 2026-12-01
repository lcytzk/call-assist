import { serve } from "@hono/node-server"
import { serveStatic } from "@hono/node-server/serve-static"
import { Hono } from "hono"
import type { IncomingMessage } from "node:http"
import { type RawData, WebSocketServer } from "ws"
import { SessionManager } from "./sessions.ts"
import { locateAdb, locateScrcpy } from "./tools.ts"
import { type DevicesResponse, type DevicesStatus, isBackendSource } from "./types.ts"
import { isAllowedOrigin } from "./origin.ts"

const sessions = new SessionManager()
const app = new Hono()

app.get("/api/health", (c) => c.json({ ok: true }))

app.get("/api/devices", async (c) => {
  const [{ info: adbInfo, adb }, scrcpy] = await Promise.all([locateAdb(), locateScrcpy()])
  const response: DevicesResponse = { status: "adb_missing", adb: adbInfo, scrcpy: scrcpy.info, devices: [] }
  if (!adb) return c.json(response)

  try {
    response.devices = await adb.listDevices()
    response.status = summarize(response.devices.map((device) => device.state))
  } catch (error) {
    response.status = "adb_error"
    response.adb = { ...adbInfo, error: error instanceof Error ? error.message : String(error) }
  }
  return c.json(response)
})

function summarize(states: string[]): DevicesStatus {
  if (states.length === 0) return "no_device"
  if (states.includes("device")) return "ready"
  if (states.includes("unauthorized")) return "unauthorized"
  return "offline"
}

const webDist = process.env.WEB_DIST
if (webDist) {
  app.use("/*", serveStatic({ root: webDist }))
  app.get("*", serveStatic({ path: `${webDist}/index.html` }))
}

const server = serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 8000), hostname: "127.0.0.1" })

const wss = new WebSocketServer({ noServer: true })

server.on("upgrade", (request: IncomingMessage, socket, head) => {
  const url = new URL(request.url ?? "/", "http://localhost")
  if (url.pathname !== "/api/stream" || !isAllowedOrigin(request.headers.origin, request.headers.host)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
    socket.destroy()
    return
  }
  wss.handleUpgrade(request, socket, head, (ws) => handleStream(ws, url))
})

function handleStream(ws: import("ws").WebSocket, url: URL): void {
  const source = url.searchParams.get("source") ?? ""
  const serial = url.searchParams.get("serial") || undefined
  if (!isBackendSource(source)) {
    ws.send(JSON.stringify({ type: "error", message: `未知的音频来源: ${source}`, details: [] }))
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

  const sessionReady = sessions.start(source, serial, sink)
  ws.on("message", (raw: RawData) => {
    if (raw.toString() === "stop") void sessionReady.then((session) => session.end("client"))
  })
  ws.on("close", () => {
    void sessionReady.then((session) => {
      sessions.release(session)
      return session.end("client-closed")
    })
  })
}

let shuttingDown = false
function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  sessions.endAllNow()
}

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => {
    shutdown()
    process.exit(0)
  })
}
process.on("exit", shutdown)
