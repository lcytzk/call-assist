const KEY = "call-assist.question-checks"

export interface CheckStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function loadChecked(storage: CheckStorage): Set<string> {
  try {
    const value: unknown = JSON.parse(storage.getItem(KEY) ?? "[]")
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [])
  } catch {
    return new Set()
  }
}

export function saveChecked(storage: CheckStorage, checked: ReadonlySet<string>): void {
  try {
    storage.setItem(KEY, JSON.stringify([...checked]))
  } catch {
    // blocked storage just forgets the ticks
  }
}

export function clearChecked(storage: CheckStorage): void {
  saveChecked(storage, new Set())
}

export function toggleChecked(checked: ReadonlySet<string>, question: string): Set<string> {
  const next = new Set(checked)
  if (!next.delete(question)) next.add(question)
  return next
}

/** Ticks follow the question's own text, so editing other lines keeps them and changing the question drops its tick. */
export function ticksFor(checked: ReadonlySet<string>, questions: readonly string[]): Set<string> {
  return new Set(questions.filter((question) => checked.has(question)))
}
