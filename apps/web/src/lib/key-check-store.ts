import { useSyncExternalStore } from "react"
import { checkSecret } from "./secrets-client"

export type KeyCheckState =
  | { status: "checking" }
  | { status: "ok"; detail: string; latencyMs?: number }
  | { status: "failed"; reason: string; short?: string }
export type KeyChecks = Readonly<Record<string, KeyCheckState | undefined>>

let checks: KeyChecks = {}
const listeners = new Set<() => void>()

function setCheck(name: string, state: KeyCheckState): void {
  checks = { ...checks, [name]: state }
  for (const listener of listeners) listener()
}

/** Kept for the page's lifetime so the main screen can show the last result without asking again. */
export async function runKeyCheck(name: string): Promise<void> {
  if (checks[name]?.status === "checking") return
  setCheck(name, { status: "checking" })
  try {
    const result = await checkSecret(name)
    setCheck(name, result.ok ? { status: "ok", detail: result.detail, latencyMs: result.latencyMs } : { status: "failed", reason: result.reason })
  } catch (caught) {
    setCheck(name, { status: "failed", reason: `检测失败：${caught instanceof Error ? caught.message : String(caught)}` })
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function useKeyChecks(): KeyChecks {
  return useSyncExternalStore(subscribe, () => checks)
}
