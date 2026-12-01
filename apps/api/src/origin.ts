/** A page on another site must not be able to open the phone's audio, so only local or same-host pages may connect. */
export function isAllowedOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true
  let originHost: string
  try {
    originHost = new URL(origin).host
  } catch {
    return false
  }
  if (originHost === host) return true
  const hostname = originHost.replace(/:\d+$/, "")
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".localhost")
}
