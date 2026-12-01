import type { SessionSummary } from "@api/types"
import { useCallback, useEffect, useState } from "react"

export function useSessions() {
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [error, setError] = useState<string>()

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/sessions")
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      setSessions((await response.json()) as SessionSummary[])
      setError(undefined)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [])

  const remove = useCallback(
    async (id: string) => {
      const response = await fetch(`/api/sessions/${id}`, { method: "DELETE" })
      if (!response.ok && response.status !== 404) setError(`删除失败（HTTP ${response.status}）`)
      await refresh()
    },
    [refresh],
  )

  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0)
    return () => clearTimeout(first)
  }, [refresh])

  return { sessions, error, refresh, remove }
}
