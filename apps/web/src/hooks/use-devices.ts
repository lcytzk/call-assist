import type { DevicesResponse } from "@api/types"
import { useCallback, useEffect, useRef, useState } from "react"

const POLL_MS = 5000

/** The backend pushes changes over SSE; polling and the visibility refresh cover a stalled stream. */
export function useDevices() {
  const [devices, setDevices] = useState<DevicesResponse>()
  const [loading, setLoading] = useState(false)
  const [fetchError, setFetchError] = useState<string>()
  const fetching = useRef(false)

  const refresh = useCallback(async (fresh = false) => {
    if (fetching.current) return
    fetching.current = true
    if (fresh) setLoading(true)
    try {
      const response = await fetch(fresh ? "/api/devices?refresh=1" : "/api/devices")
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      setDevices((await response.json()) as DevicesResponse)
      setFetchError(undefined)
    } catch (error) {
      setFetchError(error instanceof Error ? error.message : String(error))
    } finally {
      fetching.current = false
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0)
    const poll = setInterval(() => void refresh(), POLL_MS)
    const onVisible = () => document.visibilityState === "visible" && void refresh()
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", onVisible)

    let source: EventSource | undefined
    try {
      source = new EventSource("/api/devices/events")
      source.onmessage = (event) => {
        setDevices(JSON.parse(event.data) as DevicesResponse)
        setFetchError(undefined)
      }
    } catch {
      // polling alone still keeps the status current
    }
    return () => {
      clearTimeout(first)
      clearInterval(poll)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", onVisible)
      source?.close()
    }
  }, [refresh])

  const refreshNow = useCallback(() => refresh(true), [refresh])
  return { devices, loading, fetchError, refresh: refreshNow }
}
