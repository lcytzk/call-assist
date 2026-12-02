import { useSyncExternalStore } from "react"
import { checkSecret, type ModelCheckResponse } from "./secrets-client"

type ModelChecks = Record<string, ModelCheckResponse>
export type KeyCheckState =
  | { status: "checking" }
  | { status: "ok"; detail: string; latencyMs?: number; models?: ModelChecks }
  | { status: "failed"; reason: string; short?: string; models?: ModelChecks }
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
    setCheck(name, result.ok ? { status: "ok", detail: result.detail, latencyMs: result.latencyMs, models: result.models } : { status: "failed", reason: result.reason, models: result.models })
  } catch (caught) {
    setCheck(name, { status: "failed", reason: `检测失败：${caught instanceof Error ? caught.message : String(caught)}` })
  }
}

/** A key that serves several models answers per model; the one a recogniser uses is what counts for it. */
export function checkOfModel(check: KeyCheckState | undefined, modelId: string | undefined): KeyCheckState | undefined {
  const model = modelId && check && check.status !== "checking" ? check.models?.[modelId] : undefined
  if (!model) return check
  return model.ok ? { status: "ok", detail: model.detail, latencyMs: model.latencyMs } : { status: "failed", reason: model.reason, short: model.short }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function useKeyChecks(): KeyChecks {
  return useSyncExternalStore(subscribe, () => checks)
}
