import type { DevicesResponse } from "@api/types"
import { useCallback, useEffect, useState } from "react"

export function useDevices() {
  const [devices, setDevices] = useState<DevicesResponse>()
  const [loading, setLoading] = useState(false)
  const [fetchError, setFetchError] = useState<string>()

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch("/api/devices")
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      setDevices((await response.json()) as DevicesResponse)
      setFetchError(undefined)
    } catch (error) {
      setFetchError(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const first = setTimeout(refresh, 0)
    window.addEventListener("focus", refresh)
    return () => {
      clearTimeout(first)
      window.removeEventListener("focus", refresh)
    }
  }, [refresh])

  return { devices, loading, fetchError, refresh }
}
