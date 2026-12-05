import { type ChildProcess, spawn } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { macPlayback } from "./mac-playback.ts"

export interface MacPlayer {
  /** Resolves when this sentence starts to play (after the ones before it); `startMs` is the wait. */
  play(wav: Buffer): Promise<{ startMs: number }>
  killNow(): void
}

/** Plays on this Mac's default output through afplay, one sentence at a time. */
export class AfplayPlayer implements MacPlayer {
  private tail: Promise<unknown> = Promise.resolve()
  private child?: ChildProcess

  constructor(private readonly spawnFn: typeof spawn = spawn) {}

  play(wav: Buffer): Promise<{ startMs: number }> {
    const queuedAt = Date.now()
    return new Promise((resolveStart, rejectStart) => {
      this.tail = this.tail.then(
        () =>
          new Promise<void>((finished) => {
            const dir = mkdtempSync(join(tmpdir(), "call-assist-speak-"))
            const file = join(dir, "speech.wav")
            let began = false
            const done = () => {
              if (began) macPlayback.end()
              rmSync(dir, { recursive: true, force: true })
              this.child = undefined
              finished()
            }
            try {
              writeFileSync(file, wav)
              const child = this.spawnFn("afplay", [file], { stdio: "ignore" })
              this.child = child
              child.once("error", (error) => {
                rejectStart(error)
                done()
              })
              child.once("spawn", () => {
                began = true
                macPlayback.begin()
                resolveStart({ startMs: Date.now() - queuedAt })
              })
              child.once("close", done)
            } catch (error) {
              rejectStart(error)
              done()
            }
          }),
      )
    })
  }

  killNow(): void {
    this.child?.kill("SIGKILL")
  }
}
