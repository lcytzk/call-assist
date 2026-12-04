import { useEffect, useSyncExternalStore } from "react"
import { captureDisabled } from "@/lib/capture-flag"
import type { LocalTranslator } from "@/lib/local-translator"

const DISABLED = captureDisabled(location.search)

/** Keeps the local translator running while it is the selected one, and says how it is doing. */
export function useLocalMt(translator: LocalTranslator, selected: boolean) {
  useEffect(() => {
    if (!selected || DISABLED) return
    translator.open()
    return () => translator.close()
  }, [translator, selected])
  return { status: useSyncExternalStore(translator.subscribe, translator.getStatus), retry: translator.retry }
}
