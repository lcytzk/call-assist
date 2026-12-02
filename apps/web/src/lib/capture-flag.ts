/** For headless checks: the page renders as usual but never takes over the phone audio. */
export function captureDisabled(search: string): boolean {
  return new URLSearchParams(search).get("nocapture") === "1"
}
