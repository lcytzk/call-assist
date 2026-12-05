const CALL_SOURCES = new Set(["VOICE_COMMUNICATION", "VOICE_CALL"])
const EVENT = /rec (start|update|stop) riid:(\d+) .*?src:(\w+) .*?pack:(\S+)/

/** The "Recording Activity" section of `dumpsys audio` only, which keeps the poll small. */
export const RECORDING_PROBE = "dumpsys audio | sed -n '/^### Recording Activity/,/^$/p'"

/** The package whose call recording is open now: a recording is open from its start or update until its stop. */
export function activeCallRecording(dumpsys: string): string | undefined {
  const last = new Map<string, { event: string; source: string; pack: string }>()
  for (const line of dumpsys.split(/\r?\n/)) {
    const match = EVENT.exec(line)
    if (match) last.set(match[2], { event: match[1], source: match[3], pack: match[4] })
  }
  for (const { event, source, pack } of last.values()) if (event !== "stop" && CALL_SOURCES.has(source)) return pack
  return undefined
}
