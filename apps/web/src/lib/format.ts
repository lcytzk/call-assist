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
