import type { LocalMtMessage, LocalMtRequest, LocalMtStatus } from "@api/local-mt/types"
import type { LocalSentence } from "./conversation"

const RECONNECT_MS = 2000

export interface TranslatorSocket {
  readyState: number
  send(data: string): void
  close(): void
  onopen: (() => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onclose: (() => void) | null
}

interface Waiting {
  onText: (zh: string) => void
  resolve: (zh: string) => void
  reject: (error: Error) => void
}

const OPEN = 1

/** The page's end of the local translator: the socket that keeps its process running, and the sentences sent over it. */
export class LocalTranslator {
  private socket?: TranslatorSocket
  private opened = false
  private again?: ReturnType<typeof setTimeout>
  private status: LocalMtStatus = { state: "off" }
  private readonly listeners = new Set<() => void>()
  private readonly waiting = new Map<string, Waiting>()
  private unsent: string[] = []
  private counter = 0

  private readonly connect: () => TranslatorSocket

  constructor(connect: () => TranslatorSocket) {
    this.connect = connect
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  getStatus = (): LocalMtStatus => this.status

  open(): void {
    if (this.opened) return
    this.opened = true
    this.dial()
  }

  close(): void {
    if (!this.opened) return
    this.opened = false
    clearTimeout(this.again)
    const socket = this.socket
    this.socket = undefined
    if (socket?.readyState === OPEN) socket.send("release")
    socket?.close()
    this.fail("本地翻译已停止")
    this.setStatus({ state: "off" })
  }

  retry = (): void => {
    if (this.socket?.readyState === OPEN) this.socket.send("retry")
  }

  translate = (sentence: LocalSentence, onText: (zh: string) => void): Promise<string> => {
    if (!this.opened) return Promise.reject(new Error("本地翻译没有启动"))
    const id = String(++this.counter)
    const request: LocalMtRequest = { type: "translate", id, conversation: String(sentence.conversation), text: sentence.text, context: sentence.context, direction: sentence.direction, standalone: sentence.standalone, ...sentence.speak }
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { onText, resolve, reject })
      this.send(JSON.stringify(request))
    })
  }

  reset = (): void => {
    this.unsent = []
    this.waiting.clear()
    if (this.socket?.readyState === OPEN) this.socket.send(JSON.stringify({ type: "reset" } satisfies LocalMtRequest))
  }

  private send(data: string): void {
    if (this.socket?.readyState === OPEN) this.socket.send(data)
    else this.unsent.push(data)
  }

  private dial(): void {
    const socket = this.connect()
    this.socket = socket
    socket.onopen = () => {
      for (const data of this.unsent.splice(0)) socket.send(data)
    }
    socket.onmessage = (event) => {
      if (this.socket !== socket) return
      this.receive(JSON.parse(event.data as string) as LocalMtMessage)
    }
    socket.onclose = () => {
      if (this.socket !== socket) return
      this.fail("连不上本地翻译")
      this.setStatus({ state: "error", message: "连不上后端，正在重试" })
      this.again = setTimeout(() => this.dial(), RECONNECT_MS)
    }
  }

  private receive(message: LocalMtMessage): void {
    if (message.type === "status") return this.setStatus(message.status)
    const waiting = this.waiting.get(message.id)
    if (!waiting) return
    if (message.type === "delta") return waiting.onText(message.text)
    this.waiting.delete(message.id)
    if (message.type === "done") waiting.resolve(message.text)
    else waiting.reject(new Error(message.message))
  }

  private fail(message: string): void {
    this.unsent = []
    const waiting = [...this.waiting.values()]
    this.waiting.clear()
    for (const { reject } of waiting) reject(new Error(message))
  }

  private setStatus(status: LocalMtStatus): void {
    this.status = status
    for (const listener of this.listeners) listener()
  }
}
