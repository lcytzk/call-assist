import type { LocalAsrEngine, LocalAsrStatus } from "./engine.ts"

const CLIENT = /^[a-zA-Z0-9-]{1,64}$/
const PING_MS = 15_000

interface PageSocket {
  send(data: string): void
  ping(): void
  terminate(): void
  on(event: "message" | "pong" | "close", listener: (data: unknown) => void): void
}

/**
 * A page that has the local recogniser selected keeps this socket open; that is what keeps the process running.
 * A WebSocket and not an event stream, because the OS's proxy tells us when the former closes.
 */
export function localAsrPages(engine: LocalAsrEngine) {
  const sockets = new Map<string, number>()
  return (socket: PageSocket, client: string): void => {
    if (!CLIENT.test(client)) return socket.terminate()
    const holder = `page:${client}`
    const push = (status: LocalAsrStatus) => socket.send(JSON.stringify(status))
    sockets.set(holder, (sockets.get(holder) ?? 0) + 1)
    const unsubscribe = engine.subscribe(push)
    engine.hold(holder)
    push(engine.status)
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
      if (String(data) === "release") engine.release(holder)
      else if (String(data) === "retry") engine.retry()
    })
    socket.on("close", () => {
      clearInterval(ping)
      unsubscribe()
      const left = sockets.get(holder)! - 1
      sockets.set(holder, left)
      if (!left) engine.releaseLater(holder)
    })
  }
}
