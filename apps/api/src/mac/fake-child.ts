import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"

export function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
    killed: false,
    kill: (signal?: string) => {
      child.killed = true
      child.signals.push(signal ?? "")
      queueMicrotask(() => child.emit("close", 0))
    },
    signals: [] as string[],
  })
  return child
}

export function fakeSpawn() {
  const spawned: { command: string; args: string[]; child: ReturnType<typeof fakeChild> }[] = []
  const spawnFn = ((command: string, args: string[]) => {
    const child = fakeChild()
    spawned.push({ command, args, child })
    return child
  }) as never
  return { spawned, spawnFn }
}
