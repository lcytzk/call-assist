import type { ConversationSnapshot } from "./conversation"
import { checkOfModel, type KeyChecks } from "./key-check-store"
import type { Recognizer } from "./recognizers"
import { DEEPSEEK_KEY } from "./reply-providers"
import type { ReplyProvider } from "./reply-client"

export type Health = { kind: "unknown" } | { kind: "missing"; names: string[] } | { kind: "error"; message: string } | { kind: "ok" }

type Configured = Record<string, boolean> | undefined

function failedCheck(checks: KeyChecks, keyName: string, name: string, modelId?: string): Health | undefined {
  const check = checkOfModel(checks[keyName], modelId)
  return check?.status === "failed" ? { kind: "error", message: `${name} key：${check.reason}` } : undefined
}

export function recognitionHealth(recognizer: Recognizer, configured: Configured, checks: KeyChecks): Health {
  if (!configured) return { kind: "unknown" }
  if (!configured[recognizer.keyName]) return { kind: "missing", names: [recognizer.keyName] }
  return failedCheck(checks, recognizer.keyName, recognizer.shortName, recognizer.modelId) ?? { kind: "ok" }
}

export function replyHealth(replyProvider: ReplyProvider, configured: Configured, snapshot: ConversationSnapshot, checks: KeyChecks): Health {
  if (!configured) return { kind: "unknown" }
  if (replyProvider === "deepseek" && !configured[DEEPSEEK_KEY]) return { kind: "missing", names: [DEEPSEEK_KEY] }
  const failed = replyProvider === "deepseek" ? failedCheck(checks, DEEPSEEK_KEY, "DeepSeek") : undefined
  if (failed) return failed
  const message = snapshot.blocked?.message ?? snapshot.entries.findLast((entry) => entry.replyError)?.replyError
  return message ? { kind: "error", message } : { kind: "ok" }
}

/** The model is idle only when suggestions are off and the recogniser already supplies the Chinese. */
export function modelNeeded(suggestReply: boolean, providerTranslates: boolean): boolean {
  return suggestReply || !providerTranslates
}
