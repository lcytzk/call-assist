const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1"])

function firstValue(header: string | string[] | undefined): string | undefined {
  const value = Array.isArray(header) ? header[0] : header
  return value?.split(",")[0]?.trim() || undefined
}

/**
 * A page on another site must not be able to open the phone's audio, so only local or same-host pages may connect.
 * Behind the OS proxy `host` is the app's own address, so the page's address arrives in `x-forwarded-host`.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  host: string | undefined,
  forwardedHost?: string | string[],
): boolean {
  if (!origin) return true
  let originHost: string
  try {
    originHost = new URL(origin).host
  } catch {
    return false
  }
  if (originHost === host || originHost === firstValue(forwardedHost)) return true
  const hostname = originHost.replace(/:\d+$/, "")
  return LOCAL_HOSTNAMES.has(hostname) || hostname.endsWith(".localhost")
}
