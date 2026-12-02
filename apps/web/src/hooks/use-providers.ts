import { useCallback, useEffect, useMemo, useState } from "react"
import { DEEPSEEK_KEY } from "@/lib/reply-providers"

export interface ProviderStatus {
  id: string
  label: string
  configured: boolean
  keyName: string
  model: string
  region?: string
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

  const configured = useMemo(
    () =>
      reply
        ? {
            ...Object.fromEntries(stt.map((provider) => [provider.keyName, provider.configured])),
            [DEEPSEEK_KEY]: reply.deepseek.configured,
          }
        : undefined,
    [stt, reply],
  )

  return { stt, reply, configured, error, refresh }
}
