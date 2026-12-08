import type { DevicesResponse } from "@api/types"
import { useCallback, useEffect, useRef, useState } from "react"

/** Device discovery runs on entry to phone mode and on explicit refresh. */
export function useDevices(active = true) {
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
    if (!active) {
      setDevices(undefined)
      setFetchError(undefined)
      return
    }

    const first = setTimeout(() => void refresh(), 0)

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
      source?.close()
    }
  }, [active, refresh])

  const refreshNow = useCallback(() => refresh(true), [refresh])
  return { devices, loading, fetchError, refresh: refreshNow }
}
