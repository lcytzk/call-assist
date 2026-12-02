import { useCallback, useSyncExternalStore } from "react"

const NAVIGATED_IN_APP = { inApp: true }

function subscribe(listener: () => void): () => void {
  window.addEventListener("popstate", listener)
  return () => window.removeEventListener("popstate", listener)
}

export function usePathname() {
  const pathname = useSyncExternalStore(subscribe, () => window.location.pathname)

  const navigate = useCallback((to: string) => {
    if (window.location.pathname === to) return
    window.history.pushState(NAVIGATED_IN_APP, "", to)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }, [])

  const back = useCallback((fallback: string) => {
    if ((window.history.state as typeof NAVIGATED_IN_APP | null)?.inApp) {
      window.history.back()
      return
    }
    window.history.replaceState(NAVIGATED_IN_APP, "", fallback)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }, [])

  return { pathname, navigate, back }
}
