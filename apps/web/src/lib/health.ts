import type { LocalAsrStatus } from "@api/local-asr/types"
import type { ConversationSnapshot } from "./conversation"
import type { KeyChecks } from "./key-check-store"
import type { Recognizer } from "./recognizers"
import { DEEPSEEK_KEY } from "./reply-providers"
import type { ReplyProvider } from "./reply-client"

export type Health = { kind: "unknown" } | { kind: "starting" } | { kind: "missing"; names: string[] } | { kind: "error"; message: string } | { kind: "ok" }

type Configured = Record<string, boolean> | undefined

function failedCheck(checks: KeyChecks, keyName: string, name: string): Health | undefined {
  const check = checks[keyName]
  return check?.status === "failed" ? { kind: "error", message: `${name} key：${check.reason}` } : undefined
}

export function recognitionHealth(recognizer: Recognizer, configured: Configured, checks: KeyChecks, local?: LocalAsrStatus): Health {
  if (recognizer.local) return localHealth(local)
  if (!configured) return { kind: "unknown" }
  if (!configured[recognizer.keyName]) return { kind: "missing", names: [recognizer.keyName] }
  return failedCheck(checks, recognizer.keyName, recognizer.shortName) ?? { kind: "ok" }
}

export function replyHealth(replyProvider: ReplyProvider, configured: Configured, snapshot: ConversationSnapshot, checks: KeyChecks): Health {
  if (!configured) return { kind: "unknown" }
  if (replyProvider === "deepseek" && !configured[DEEPSEEK_KEY]) return { kind: "missing", names: [DEEPSEEK_KEY] }
  const failed = replyProvider === "deepseek" ? failedCheck(checks, DEEPSEEK_KEY, "DeepSeek") : undefined
  if (failed) return failed
  const message = snapshot.blocked?.message ?? latestReplyError(snapshot)
  return message ? { kind: "error", message } : { kind: "ok" }
}

/** A failure only counts until a later line got its reply: one transient error must not stick. */
function latestReplyError(snapshot: ConversationSnapshot): string | undefined {
  for (const entry of snapshot.entries.toReversed()) {
    if (entry.replyError) return entry.replyError
    if (entry.reply) return undefined
  }
  return undefined
}

export function localHealth(local: LocalAsrStatus | undefined): Health {
  if (local?.state === "ready") return { kind: "ok" }
  if (local?.state === "starting") return { kind: "starting" }
  return local?.state === "error" ? { kind: "error", message: local.message ?? "本地识别出错" } : { kind: "unknown" }
}

export type StatusTone = "ok" | "busy" | "bad" | "idle"
export interface HealthStatus {
  tone: StatusTone
  text: string
}

/** What a switch panel row shows beside a choice: a dot colour and, when it is not fine, why. */
export function healthStatus(health: Health): HealthStatus {
  switch (health.kind) {
    case "ok":
      return { tone: "ok", text: "可用" }
    case "starting":
      return { tone: "busy", text: "启动中" }
    case "missing":
      return { tone: "bad", text: `未配置 ${health.names.join("、")}` }
    case "error":
      return { tone: "bad", text: health.message }
    default:
      return { tone: "idle", text: "未启动" }
  }
}
