export function formatClock(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
}

export function formatDb(db: number): string {
  return db <= -90 ? "-∞" : db.toFixed(1)
}

export function formatTimeOfDay(date: Date): string {
  return date.toLocaleTimeString("zh-CN", { hour12: false })
}

export function formatKilobytes(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${(bytes / 1000).toFixed(1)} kB`
}

/** Real values down to the noise floor, unlike the meter's "-∞". */
export function formatLevelDb(db: number): string {
  return db <= -119 ? "-∞" : db.toFixed(1)
}

export function formatGainDb(db: number): string {
  return `${db >= 0 ? "+" : "-"}${Math.abs(db).toFixed(1)}`
}

export function formatDuration(seconds: number): string {
  return formatClock(Math.round(seconds) * 1000)
}

export function formatSessionTime(iso: string): string {
  const date = new Date(iso)
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`
}

/** Wall-clock time for lines that were typed, mm:ss into the recording for the rest. */
export function formatEntryTime(entry: { startMs: number; timing: string }): string {
  return entry.timing === "manual" ? formatTimeOfDay(new Date(entry.startMs)) : formatClock(entry.startMs)
}
