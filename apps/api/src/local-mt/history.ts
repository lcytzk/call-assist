export type Pair = [source: string, translation: string]

const BLOCK = 8

/**
 * The previous 8 to 15 sentences. The oldest are dropped a block at a time, not one by one,
 * so the start of the prompt stays the same and its cache can be reused.
 */
export function historyWindow(history: readonly Pair[]): Pair[] {
  return history.slice(Math.max(0, (Math.floor(history.length / BLOCK) - 1) * BLOCK))
}
