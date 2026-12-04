import type { LocalWorkerStatus } from "./local-worker.ts"

const CLIENT = /^[a-zA-Z0-9-]{1,64}$/
const PING_MS = 15_000

interface PageSocket {
  send(data: string): void
  ping(): void
  terminate(): void
  on(event: "message" | "pong" | "close", listener: (data: unknown) => void): void
}

interface Held {
  readonly status: LocalWorkerStatus
  subscribe(listener: (status: LocalWorkerStatus) => void): () => void
  hold(holder: string): void
  release(holder: string): void
  releaseLater(holder: string): void
  retry(): void
}

export interface PageProtocol {
  status(status: LocalWorkerStatus): object
  /** Any text other than `release` and `retry`. */
  message?(text: string, holder: string, send: (data: object) => void): void
}

/**
 * A page that has a local model selected keeps a socket open; that is what keeps the process running.
 * A WebSocket and not an event stream, because the OS's proxy tells us when the former closes.
 */
export function localWorkerPages(worker: Held, protocol: PageProtocol) {
  const sockets = new Map<string, number>()
  return (socket: PageSocket, client: string): void => {
    if (!CLIENT.test(client)) return socket.terminate()
    const holder = `page:${client}`
    const send = (data: object) => socket.send(JSON.stringify(data))
    const push = (status: LocalWorkerStatus) => send(protocol.status(status))
    sockets.set(holder, (sockets.get(holder) ?? 0) + 1)
    const unsubscribe = worker.subscribe(push)
    worker.hold(holder)
    push(worker.status)
    // a computer that went to sleep never closes its socket
    let alive = true
    const ping = setInterval(() => {
      if (!alive) return socket.terminate()
      alive = false
      socket.ping()
    }, PING_MS)
    socket.on("pong", () => {
      alive = true
    })
    socket.on("message", (data) => {
      const text = String(data)
      if (text === "release") worker.release(holder)
      else if (text === "retry") worker.retry()
      else protocol.message?.(text, holder, send)
    })
    socket.on("close", () => {
      clearInterval(ping)
      unsubscribe()
      const left = sockets.get(holder)! - 1
      sockets.set(holder, left)
      if (!left) worker.releaseLater(holder)
    })
  }
}
