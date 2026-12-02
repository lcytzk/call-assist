import { useSyncExternalStore } from "react"

const DESKTOP_QUERY = "(min-width: 1024px)"

function subscribe(listener: () => void): () => void {
  const query = window.matchMedia(DESKTOP_QUERY)
  query.addEventListener("change", listener)
  return () => query.removeEventListener("change", listener)
}

export function useDesktop(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(DESKTOP_QUERY).matches)
}
