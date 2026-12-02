export type ColumnLayout = "two" | "three"
export type ColumnSizes = Partial<Record<ColumnLayout, number[]>>

export const COLUMN_COUNT: Record<ColumnLayout, number> = { two: 2, three: 3 }
export const COLUMN_MIN_REM: Record<ColumnLayout, number[]> = { two: [20, 18], three: [20, 18, 18] }
export const HANDLE_REM = 0.5

/** Same proportions and minimums as the layout had before it could be resized. */
export const DEFAULT_TEMPLATE: Record<ColumnLayout, string> = {
  two: `minmax(0,1fr) ${HANDLE_REM}rem 25rem`,
  three: `minmax(26rem,1.15fr) ${HANDLE_REM}rem minmax(24rem,0.75fr) ${HANDLE_REM}rem minmax(22rem,1fr)`,
}

const SUM_TOLERANCE = 0.02
const MIN_FRACTION = 0.05

function validFractions(value: unknown, count: number): number[] | undefined {
  if (!Array.isArray(value) || value.length !== count) return undefined
  if (!value.every((item) => typeof item === "number" && Number.isFinite(item) && item >= MIN_FRACTION && item <= 1)) return undefined
  const sum = (value as number[]).reduce((total, item) => total + item, 0)
  return Math.abs(sum - 1) <= SUM_TOLERANCE ? (value as number[]) : undefined
}

export function parseColumnSizes(value: unknown): ColumnSizes {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>
  const sizes: ColumnSizes = {}
  for (const layout of ["two", "three"] as const) {
    const fractions = validFractions(raw[layout], COLUMN_COUNT[layout])
    if (fractions) sizes[layout] = fractions
  }
  return sizes
}

/** Minimums shrink together when the container is too narrow for all of them. */
export function fitMins(minsPx: number[], totalPx: number): number[] {
  const sum = minsPx.reduce((total, min) => total + min, 0)
  return sum > totalPx && sum > 0 ? minsPx.map((min) => (min * totalPx) / sum) : minsPx
}

/** Moves the boundary after column `boundary` by `deltaPx`; the neighbours trade width, nothing else changes. */
export function dragBoundary(widths: number[], boundary: number, deltaPx: number, minsPx: number[]): number[] {
  const pair = widths[boundary] + widths[boundary + 1]
  const low = minsPx[boundary]
  const high = pair - minsPx[boundary + 1]
  if (high < low) return widths
  const left = Math.min(high, Math.max(low, widths[boundary] + deltaPx))
  const next = [...widths]
  next[boundary] = left
  next[boundary + 1] = pair - left
  return next
}

export function toFractions(widths: number[]): number[] {
  const total = widths.reduce((sum, width) => sum + width, 0)
  return widths.map((width) => width / total)
}

export function fractionsTemplate(fractions: number[], minsRem: number[]): string {
  return fractions.map((fraction, index) => `minmax(${minsRem[index]}rem,${(fraction * 100).toFixed(3)}fr)`).join(` ${HANDLE_REM}rem `)
}
