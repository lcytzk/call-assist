import type { FakeConnection } from "../fake-server.ts"
import type { ProviderId } from "../types.ts"

/** What a provider does to a session; each one is replayed by the harness on every connection. */
export type Behaviour =
  | { kind: "handshake"; status: number; body: string }
  | { kind: "frame"; frame: object; then?: "drop" | "close" }
  | { kind: "close"; code: number; reason: string }
  | { kind: "drop" }
  | { kind: "healthy" }

/**
 * fatal: one error for the page, no reconnect. retry: errors keep coming, each with a reconnect.
 * show: one error, the connection stays.
 */
export type Outcome = "fatal" | "retry" | "show"

export interface FailureScenario {
  name: string
  behaviour: Behaviour
  /** Right after the greeting, or (default) when the first audio arrives. */
  at?: "greeting" | "audio"
  outcome: Outcome
  /** The server's own words, which every message for the page must carry. None when the server said nothing. */
  said?: string[]
  /** The same behaviour played at the key check: the reason must contain these. */
  keyCheck?: string[]
}

export interface HttpKeyCheckShape {
  name: string
  status: number
  body: unknown
  ok: boolean
  /** In `detail` when ok, in `reason` when not. */
  contains: string[]
}

export interface ProviderFixture {
  id: ProviderId
  docs: string[]
  /** What the server says on its own when a connection opens. */
  greet(connection: FakeConnection): void
  /** What a healthy server answers to a message from the client. */
  answer(connection: FakeConnection, message: string | Buffer): void
  isAudio(message: string | Buffer): boolean
  scenarios: FailureScenario[]
  httpKeyChecks: HttpKeyCheckShape[]
}

export const frameOf = (message: string | Buffer): Record<string, unknown> => (typeof message === "string" ? (JSON.parse(message) as Record<string, unknown>) : {})

export function send(connection: FakeConnection, message: object): void {
  connection.ws.send(JSON.stringify(message))
}

export function play(connection: FakeConnection, behaviour: Behaviour): void {
  const { ws } = connection
  switch (behaviour.kind) {
    case "frame":
      // terminate() loses frames still in the buffer, so the drop waits until the frame has left
      return ws.send(JSON.stringify(behaviour.frame), () => (behaviour.then === "drop" ? ws.terminate() : behaviour.then === "close" ? ws.close(1000, "done") : undefined))
    case "close":
      return ws.close(behaviour.code, behaviour.reason)
    case "drop":
      return ws.terminate()
    case "handshake":
    case "healthy":
      return
  }
}
