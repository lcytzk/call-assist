import { EventEmitter } from "node:events"
import { describe, expect, it } from "vitest"
import { AfplayPlayer } from "./mac-player.ts"

function fakeSpawn() {
  const started: { args: string[]; child: EventEmitter & { kill: () => void } }[] = []
  const spawnFn = ((command: string, args: string[]) => {
    expect(command).toBe("afplay")
    const child = Object.assign(new EventEmitter(), { kill: () => {} })
    started.push({ args, child })
    queueMicrotask(() => child.emit("spawn"))
    return child
  }) as never
  return { started, spawnFn }
}

describe("AfplayPlayer", () => {
  it("plays one sentence after the other, never on top of each other", async () => {
    const { started, spawnFn } = fakeSpawn()
    const player = new AfplayPlayer(spawnFn)
    const first = player.play(Buffer.from("a"))
    const second = player.play(Buffer.from("b"))
    await first
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(started).toHaveLength(1)
    started[0].child.emit("close")
    await second
    expect(started).toHaveLength(2)
    started[1].child.emit("close")
  })

  it("reports a player that cannot start", async () => {
    const spawnFn = (() => {
      const child = new EventEmitter()
      queueMicrotask(() => child.emit("error", new Error("spawn afplay ENOENT")))
      return child
    }) as never
    await expect(new AfplayPlayer(spawnFn).play(Buffer.from("a"))).rejects.toThrow("ENOENT")
  })
})
