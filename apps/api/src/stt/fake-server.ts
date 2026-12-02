import { createServer, type IncomingMessage } from "node:http"
import type { AddressInfo } from "node:net"
import { WebSocketServer, type WebSocket } from "ws"
import type { SttEvent } from "./types.ts"

export interface FakeConnection {
  ws: WebSocket
  request: IncomingMessage
  index: number
  received: (string | Buffer)[]
}

export interface FakeServer {
  url: string
  connections: FakeConnection[]
  /** Refuses the next `times` handshakes (default one). */
  rejectNext(status: number, body?: string, times?: number): void
  close(): Promise<void>
}

/** A local stand-in for a provider: `script` plays its side of the documented message sequence. */
export async function fakeServer(script: (connection: FakeConnection) => void): Promise<FakeServer> {
  const http = createServer()
  const wss = new WebSocketServer({ noServer: true })
  const connections: FakeConnection[] = []
  let rejection: { status: number; body: string; remaining: number } | undefined
  http.on("upgrade", (request, socket, head) => {
    if (rejection) {
      const { status, body } = rejection
      if (--rejection.remaining <= 0) rejection = undefined
      socket.write(`HTTP/1.1 ${status} Rejected\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`)
      socket.destroy()
      return
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      const connection: FakeConnection = { ws, request, index: connections.length, received: [] }
      connections.push(connection)
      ws.on("message", (data, isBinary) => connection.received.push(isBinary ? (data as Buffer) : data.toString()))
      script(connection)
    })
  })
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve))
  const port = (http.address() as AddressInfo).port
  return {
    url: `ws://127.0.0.1:${port}/`,
    connections,
    rejectNext: (status, body = "", times = 1) => void (rejection = { status, body, remaining: times }),
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate()
        wss.close()
        http.close(() => resolve())
      }),
  }
}

export function collectEvents(): { events: SttEvent[]; emit(event: SttEvent): void; of<T extends SttEvent["type"]>(type: T): Extract<SttEvent, { type: T }>[] } {
  const events: SttEvent[] = []
  return { events, emit: (event) => void events.push(event), of: (type) => events.filter((event) => event.type === type) as never }
}

export async function waitFor(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the condition")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

export const frame = (milliseconds = 100) => new Int16Array((16000 * milliseconds) / 1000).fill(1000)
