import { afterEach, describe, expect, it } from "vitest"
import type { FakeServer } from "./fake-server.ts"
import { settle, startFakeProvider, startSession } from "./failure-harness.ts"
import { PROVIDER_FIXTURES } from "./fixtures/index.ts"
import { PROVIDER_IDS } from "./types.ts"

let server: FakeServer | undefined
afterEach(async () => void (await server?.close()))

const BARE_DROP = /^连接断开（\d+）$/
const SILENT_DROP = "连接断开（1006）"
const RETRIES_SEEN = 3

it("has failure shapes for every provider", () => {
  expect(PROVIDER_FIXTURES.map((fixture) => fixture.id).sort()).toEqual([...PROVIDER_IDS].sort())
  for (const fixture of PROVIDER_FIXTURES) expect(fixture.scenarios.length, fixture.id).toBeGreaterThan(5)
})

for (const fixture of PROVIDER_FIXTURES) {
  describe(`${fixture.id} failures reach the page`, () => {
    for (const scenario of fixture.scenarios) {
      it(`${scenario.name} -> ${scenario.outcome}`, async () => {
        server = await startFakeProvider(fixture, scenario)
        const run = startSession(fixture, server)
        const words = scenario.said ?? [SILENT_DROP]

        if (scenario.outcome === "fatal") await run.waitForFatal()
        else await run.waitForErrors(scenario.outcome === "retry" ? RETRIES_SEEN : 1)
        if (scenario.outcome !== "retry") await settle()
        const errors = scenario.outcome === "retry" ? run.errors().slice(0, RETRIES_SEEN) : run.errors()
        const messages = errors.map((error) => error.message)

        for (const message of messages) {
          for (const word of words) expect(message, `a message for the page must carry "${word}"`).toContain(word)
          if (scenario.said) expect(message).not.toMatch(BARE_DROP)
        }

        if (scenario.outcome === "fatal") {
          expect(errors, "one error, no retries").toHaveLength(1)
          expect(errors[0].fatal).toBe(true)
          expect(run.statuses().filter((status) => status.state === "reconnecting")).toEqual([])
          expect(run.statuses().find((status) => status.state === "error")?.message).toBe(messages[0])
          expect(server.connections.length).toBeLessThanOrEqual(1)
        }
        if (scenario.outcome === "retry") {
          expect(errors).toHaveLength(RETRIES_SEEN)
          expect(errors.every((error) => !error.fatal)).toBe(true)
          const reconnecting = run.statuses().filter((status) => status.state === "reconnecting" && status.message)
          expect(reconnecting.length).toBeGreaterThan(0)
          for (const status of reconnecting) for (const word of words) expect(status.message).toContain(word)
        }
        if (scenario.outcome === "show") {
          expect(errors).toHaveLength(1)
          expect(errors[0].fatal).toBe(false)
          expect(run.statuses().filter((status) => status.state === "reconnecting")).toEqual([])
          expect(server.connections).toHaveLength(1)
        }
        await run.stop()
      })
    }

    it("gives up after repeated handshake failures and says why", async () => {
      const scenario = fixture.scenarios.find((candidate) => candidate.name.startsWith("handshake 503"))!
      server = await startFakeProvider(fixture, scenario)
      const run = startSession(fixture, server)
      await run.waitForFatal()
      const messages = run.errors().map((error) => error.message)
      expect(messages).toHaveLength(9)
      for (const word of scenario.said!) expect(messages.at(-1)).toContain(word)
      expect(messages.at(-1)).toContain("已放弃")
      await run.stop()
    })
  })
}
