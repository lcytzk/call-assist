import { useCallback, useEffect, useState } from "react"
export interface ProviderStatus {
  id: string
  label: string
  configured: boolean
  keyName: string
}

export interface ReplyBackendStatus {
  deepseek: { configured: boolean; model: string }
}

export function useProviders() {
  const [stt, setStt] = useState<ProviderStatus[]>([])
  const [reply, setReply] = useState<ReplyBackendStatus>()
  const [error, setError] = useState<string>()

  const refresh = useCallback(async () => {
    try {
      const [providers, replyStatus] = await Promise.all([fetch("/api/stt/providers"), fetch("/api/reply/status")])
      if (!providers.ok || !replyStatus.ok) throw new Error(`HTTP ${providers.status}/${replyStatus.status}`)
      setStt(await providers.json())
      setReply(await replyStatus.json())
      setError(undefined)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [])

  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0)
    return () => clearTimeout(first)
  }, [refresh])

  return { stt, reply, error, refresh }
}
