import { SttSession } from "../stt-session.ts"
import type { ServerMessage } from "../types.ts"
import { fakeServer, type FakeServer, waitFor } from "./fake-server.ts"
import { type FailureScenario, play, type ProviderFixture } from "./fixtures/scenario.ts"
import { PROVIDERS } from "./registry.ts"

export const FRAME_48K = new Int16Array(4800).fill(1000)
const SETTLE_MS = 150

export const settle = (milliseconds = SETTLE_MS) => new Promise((resolve) => setTimeout(resolve, milliseconds))

export async function startFakeProvider(fixture: ProviderFixture, scenario: FailureScenario): Promise<FakeServer> {
  const server = await fakeServer((connection) => {
    fixture.greet(connection)
    if (scenario.at === "greeting") play(connection, scenario.behaviour)
    let played = scenario.at === "greeting"
    connection.ws.on("message", (data, isBinary) => {
      const message = isBinary ? (data as Buffer) : data.toString()
      fixture.answer(connection, message)
      if (!played && fixture.isAudio(message)) {
        played = true
        play(connection, scenario.behaviour)
      }
    })
  })
  if (scenario.behaviour.kind === "handshake") server.rejectNext(scenario.behaviour.status, scenario.behaviour.body, Infinity)
  return server
}

/** The whole path a failure takes: provider adapter, SttSession, and the messages the page receives. */
export function startSession(fixture: ProviderFixture, server: FakeServer) {
  const sent: ServerMessage[] = []
  const session = new SttSession(
    { provider: fixture.id, keyterms: [], topic: "预约", translate: false },
    {
      secrets: { get: () => "KEY" },
      send: (message) => void sent.push(message),
      spans: () => [],
      start: (id, options, emit) => PROVIDERS[id].start(options, emit, { apiKey: "KEY", url: server.url, backoffMs: [10], flushTimeoutMs: 100 }),
    },
  )
  session.start()
  const audio = setInterval(() => session.push(FRAME_48K), 20)
  const errors = () => sent.filter((message): message is Extract<ServerMessage, { type: "stt_error" }> => message.type === "stt_error")
  const statuses = () => sent.filter((message): message is Extract<ServerMessage, { type: "stt_status" }> => message.type === "stt_status")
  const stop = async () => {
    clearInterval(audio)
    await session.stop()
  }
  return { stop, sent, errors, statuses, waitForErrors: (count: number) => waitFor(() => errors().length >= count, 5000), waitForFatal: () => waitFor(() => errors().some((error) => error.fatal), 5000) }
}
