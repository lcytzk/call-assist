import type { SpeakStatus } from "@api/speak/types"
import { useEffect, useRef, useState } from "react"
import { speakClient } from "@/lib/speak-client"
import type { SpeakSettings } from "@/lib/speak-settings"

const POLL_MS = 1500

/**
 * Keeps the backend in step with the switches and reports its status while the feature is on.
 * A page that has it off does not turn it off on load: another page may have it on.
 */
export function useSpeak(enabled: boolean, settings: SpeakSettings, serial: string | undefined, hold?: boolean) {
  const [status, setStatus] = useState<SpeakStatus>()
  const [error, setError] = useState<string>()
  const wasEnabled = useRef(false)
  const { synthesize, prewarm, strategy, autoInject } = settings

  useEffect(() => {
    if (!enabled && !wasEnabled.current) return
    wasEnabled.current = enabled
    speakClient
      .configure({ enabled, synthesize, prewarm, strategy, autoInject, serial, hold: hold ?? null })
      .then((next) => (setStatus(next), setError(undefined)))
      .catch((failure: Error) => setError(failure.message))
  }, [enabled, synthesize, prewarm, strategy, autoInject, serial, hold])

  useEffect(() => {
    if (!enabled) return
    const poll = () => speakClient.status().then(setStatus, (failure: Error) => setError(failure.message))
    const timer = setInterval(() => document.visibilityState === "visible" && void poll(), POLL_MS)
    return () => clearInterval(timer)
  }, [enabled])

  return { status: enabled ? status : undefined, error, setStatus }
}
