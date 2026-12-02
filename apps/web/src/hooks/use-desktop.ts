import { useSyncExternalStore } from "react"

function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`
  return useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia(query)
      media.addEventListener("change", listener)
      return () => media.removeEventListener("change", listener)
    },
    () => window.matchMedia(query).matches,
  )
}

export const useDesktop = () => useMinWidth(1024)
export const useWide = () => useMinWidth(1280)
