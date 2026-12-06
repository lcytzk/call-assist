import { useEffect, useState } from "react"
import { speakClient } from "@/lib/speak-client"
import { injectionView, type InjectionView } from "@/lib/injection-view"

const POLL_MS = 1500

/** How the connection into the phone call is doing, while the microphone is meant to be in it. */
export function useInjectionState(active: boolean): InjectionView {
  const [view, setView] = useState<InjectionView>(injectionView(undefined))
  useEffect(() => {
    if (!active) return setView(injectionView(undefined))
    let cancelled = false
    const poll = () => {
      if (document.visibilityState !== "visible") return
      speakClient.status().then(
        (status) => !cancelled && setView(injectionView(status.injection)),
        (failure: Error) => !cancelled && setView({ kind: "error", message: failure.message }),
      )
    }
    poll()
    const timer = setInterval(poll, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [active])
  return view
}
