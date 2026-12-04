import { describe, expect, it } from "vitest"
import { LocalTranslator, type TranslatorSocket } from "./local-translator"

function fake() {
  const sent: string[] = []
  const socket: TranslatorSocket = { readyState: 0, send: (data) => void sent.push(data), close: () => {}, onopen: null, onmessage: null, onclose: null }
  const open = () => {
    socket.readyState = 1
    socket.onopen?.()
  }
  const say = (message: object) => socket.onmessage?.({ data: JSON.stringify(message) })
  return { socket, sent, open, say }
}

describe("LocalTranslator", () => {
  it("sends sentences in order once connected, streams text, and releases on close", async () => {
    const { socket, sent, open, say } = fake()
    const translator = new LocalTranslator(() => socket)
    translator.open()
    const seen: string[] = []
    const first = translator.translate({ text: "一", conversation: 1 }, (zh) => seen.push(zh))
    const second = translator.translate({ text: "二", conversation: 1 }, () => {})
    expect(sent).toEqual([])
    open()
    expect(sent.map((data) => JSON.parse(data).text)).toEqual(["一", "二"])
    say({ type: "delta", id: "1", text: "壹" })
    say({ type: "done", id: "1", text: "壹。" })
    say({ type: "error", id: "2", message: "坏了" })
    await expect(first).resolves.toBe("壹。")
    await expect(second).rejects.toThrow("坏了")
    expect(seen).toEqual(["壹"])
    translator.close()
    expect(sent.at(-1)).toBe("release")
  })

  it("refuses when not selected and fails what is waiting when the connection drops", async () => {
    const { socket, open } = fake()
    const translator = new LocalTranslator(() => socket)
    await expect(translator.translate({ text: "一", conversation: 1 }, () => {})).rejects.toThrow("没有启动")
    translator.open()
    open()
    const waiting = translator.translate({ text: "一", conversation: 1 }, () => {})
    socket.onclose?.()
    await expect(waiting).rejects.toThrow("连不上")
    expect(translator.getStatus().state).toBe("error")
    translator.close()
  })
})
