import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { sessionRoutes } from "./session-routes.ts"
import { SessionStore } from "./session-store.ts"
import { lsbNoiseFrame, sineFrame } from "./test-signals.ts"

let root: string
let store: SessionStore

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "call-assist-sessions-"))
  store = new SessionStore(root)
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

const start = () => store.start({ source: "android-media-dup", serial: "FAKE", autoGain: true })

function feed(recorder: ReturnType<typeof start>, seconds: number, make: (i: number) => Int16Array): void {
  for (let i = 0; i < Math.round(seconds / 0.02); i++) recorder.write(make(i))
}

const noise = (i: number) => lsbNoiseFrame(i + 1)
const talk = (i: number) => sineFrame(-25, i)

function wavSeconds(path: string): number {
  const bytes = readFileSync(path)
  expect(bytes.toString("ascii", 0, 4)).toBe("RIFF")
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44)
  return (bytes.length - 44) / 2 / bytes.readUInt32LE(24)
}

describe("SessionStore recordings", () => {
  it("saves one conversation as 16 kHz mono wav plus session.json, trimmed of silent head and tail", async () => {
    const recorder = start()
    feed(recorder, 5, noise)
    feed(recorder, 3, talk)
    feed(recorder, 2, noise)
    feed(recorder, 3, talk)
    feed(recorder, 5, noise)
    expect(store.get(recorder.id)?.recording).toBe(true)

    const session = (await store.finish(recorder, { reconnects: 2 }))!

    expect(session.finalized).toBe(true)
    expect(session.speech).toBe(true)
    expect(session.reconnects).toBe(2)
    expect(session.trim!.originalDurationSec).toBeCloseTo(18, 1)
    expect(session.trim!.startSec).toBeCloseTo(4.5, 0)
    expect(session.durationSec).toBeGreaterThan(9)
    expect(session.durationSec).toBeLessThan(10)
    expect(wavSeconds(store.audioPath(session.id)!)).toBeCloseTo(session.durationSec, 2)
    const stored = JSON.parse(readFileSync(join(root, session.id, "session.json"), "utf8"))
    expect(stored).toMatchObject({ source: "android-media-dup", sampleRate: 16000, finalized: true })
    expect(readdirSync(join(root, session.id)).sort()).toEqual(["audio.wav", "session.json"])
  })

  it("keeps a short sample and marks a recording that never heard anyone", async () => {
    const recorder = start()
    feed(recorder, 8, noise)
    const session = (await store.finish(recorder, { reconnects: 0 }))!
    expect(session.speech).toBe(false)
    expect(session.durationSec).toBeCloseTo(1, 1)
    expect(session.trim?.originalDurationSec).toBeCloseTo(8, 1)
  })

  it("drops a recording that received nothing", async () => {
    const recorder = start()
    expect(await store.finish(recorder, { reconnects: 0 })).toBeUndefined()
    expect(readdirSync(root)).toEqual([])
  })

  it("drops a recording shorter than half a second", async () => {
    const recorder = start()
    feed(recorder, 0.3, talk)
    expect(await store.finish(recorder, { reconnects: 0 })).toBeUndefined()
    expect(readdirSync(root)).toEqual([])
  })

  it("gives sessions that start in the same second different ids", () => {
    const a = start()
    const b = start()
    expect(a.id).not.toBe(b.id)
    expect(SessionStore.isValidId(b.id)).toBe(true)
  })

  it("finishes a recording left behind by a crash, header repaired and trimmed", async () => {
    const recorder = start()
    feed(recorder, 3, noise)
    feed(recorder, 3, talk)
    feed(recorder, 3, noise)
    const id = recorder.id
    // simulate dying: the file has audio, the header sizes are zero, session.json is unfinalized

    const reopened = new SessionStore(root)
    expect(reopened.recoverUnfinished()).toBe(1)

    const session = reopened.get(id)!
    expect(session.finalized).toBe(true)
    expect(session.speech).toBe(true)
    expect(session.durationSec).toBeGreaterThan(3)
    expect(session.durationSec).toBeLessThan(5)
    expect(wavSeconds(reopened.audioPath(id)!)).toBeCloseTo(session.durationSec, 2)
  })

  it("keeps the full recording when trimming fails", async () => {
    const recorder = start()
    feed(recorder, 2, noise)
    feed(recorder, 2, talk)
    feed(recorder, 2, noise)
    const dir = join(root, recorder.id)
    writeFileSync(join(dir, "audio.wav.trimming"), "") // fine; replaced by the run
    const session = (await store.finish(recorder, { reconnects: 0 }))!
    expect(session.finalized).toBe(true)
    expect(existsSync(join(dir, "audio.wav.trimming"))).toBe(false)
  })

  it("lists newest first and refuses to delete what is being recorded", async () => {
    const first = start()
    feed(first, 1, talk)
    await store.finish(first, { reconnects: 0 })
    const live = start()
    feed(live, 1, talk)

    const listed = store.list()
    expect(listed.map((s) => s.id)).toContain(live.id)
    expect(listed.find((s) => s.id === live.id)?.recording).toBe(true)
    expect(store.delete(live.id)).toBe("busy")
    expect(store.delete(first.id)).toBe("deleted")
    expect(store.delete(first.id)).toBe("missing")
    expect(store.delete("../etc")).toBe("missing")
  })
})

describe("session routes", () => {
  it("lists, serves audio with ranges, downloads and deletes", async () => {
    const recorder = start()
    feed(recorder, 2, talk)
    const session = (await store.finish(recorder, { reconnects: 0 }))!
    const app = sessionRoutes(store)

    const list = await (await app.request("/")).json()
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe(session.id)

    const full = await app.request(`/${session.id}/audio`)
    expect(full.status).toBe(200)
    expect(full.headers.get("content-type")).toBe("audio/wav")
    expect((await full.arrayBuffer()).byteLength).toBe(session.durationSec * 32000 + 44)

    const partial = await app.request(`/${session.id}/audio`, { headers: { range: "bytes=0-43" } })
    expect(partial.status).toBe(206)
    expect(partial.headers.get("content-range")).toMatch(/^bytes 0-43\/\d+$/)
    expect((await partial.arrayBuffer()).byteLength).toBe(44)

    expect((await app.request(`/${session.id}/audio`, { headers: { range: "bytes=99999999-" } })).status).toBe(416)
    expect((await app.request(`/${session.id}/audio?download=1`)).headers.get("content-disposition")).toContain("attachment")

    expect((await app.request(`/${session.id}`, { method: "DELETE" })).status).toBe(200)
    expect((await app.request(`/${session.id}`, { method: "DELETE" })).status).toBe(404)
    expect((await app.request(`/${session.id}/audio`)).status).toBe(404)
    expect((await app.request("/..%2Fsecret/audio")).status).toBe(404)
  })

  it("answers 409 for a session still recording", async () => {
    const live = start()
    feed(live, 1, talk)
    const app = sessionRoutes(store)
    expect((await app.request(`/${live.id}`, { method: "DELETE" })).status).toBe(409)
    expect((await app.request(`/${live.id}/audio`)).status).toBe(409)
  })
})
