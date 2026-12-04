import type { LocalAsrStatus } from "@api/local-asr/types"
import { useCallback, useEffect, useRef, useState } from "react"
import { captureDisabled } from "@/lib/capture-flag"

const clientId = Math.random().toString(36).slice(2)
const RECONNECT_MS = 2000
/** `?nocapture=1` pages only look; they must not start the model either. */
const DISABLED = captureDisabled(location.search)

/** Keeps the local recogniser running while it is the selected one, and says how it is doing. */
export function useLocalAsr(selected: boolean) {
  const [status, setStatus] = useState<LocalAsrStatus>({ state: "off" })
  const socket = useRef<WebSocket>(undefined)

  useEffect(() => {
    if (!selected || DISABLED) return
    let done = false
    let again: ReturnType<typeof setTimeout> | undefined
    const open = () => {
      const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/local-asr/ws?client=${clientId}`)
      socket.current = ws
      ws.onmessage = (event) => setStatus(JSON.parse(event.data as string) as LocalAsrStatus)
      ws.onclose = () => {
        if (done) return
        setStatus({ state: "error", message: "连不上后端，正在重试" })
        again = setTimeout(open, RECONNECT_MS)
      }
    }
    open()
    return () => {
      done = true
      clearTimeout(again)
      const ws = socket.current
      if (ws?.readyState === WebSocket.OPEN) ws.send("release")
      ws?.close()
      setStatus({ state: "off" })
    }
  }, [selected])

  const retry = useCallback(() => socket.current?.send("retry"), [])
  return { status, retry }
}
