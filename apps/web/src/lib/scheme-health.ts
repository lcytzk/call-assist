import type { ConversationSnapshot } from "./conversation"
import type { ReplyProvider } from "./reply-client"
import type { KeyChecks } from "./key-check-store"
import { DEEPSEEK_KEY, type Scheme } from "./schemes"

export type Health = { kind: "unknown" } | { kind: "missing"; names: string[] } | { kind: "error"; message: string } | { kind: "ok" }

type Configured = Record<string, boolean> | undefined

function failedCheck(checks: KeyChecks, keyName: string, name: string): Health | undefined {
  const check = checks[keyName]
  return check?.status === "failed" ? { kind: "error", message: `${name} key：${check.reason}` } : undefined
}

export function replyHealth(replyProvider: ReplyProvider, configured: Configured, snapshot: ConversationSnapshot, checks: KeyChecks): Health {
  if (!configured) return { kind: "unknown" }
  if (replyProvider === "deepseek" && !configured[DEEPSEEK_KEY]) return { kind: "missing", names: [DEEPSEEK_KEY] }
  const failed = replyProvider === "deepseek" ? failedCheck(checks, DEEPSEEK_KEY, "DeepSeek") : undefined
  if (failed) return failed
  const message = snapshot.blocked?.message ?? snapshot.entries.findLast((entry) => entry.replyError)?.replyError
  return message ? { kind: "error", message } : { kind: "ok" }
}

export function schemeHealth(scheme: Scheme, replyProvider: ReplyProvider, configured: Configured, snapshot: ConversationSnapshot, checks: KeyChecks): Health {
  const reply = replyHealth(replyProvider, configured, snapshot, checks)
  if (!configured) return reply
  const missingRecognizer = scheme.sttKey && !configured[scheme.sttKey] ? [scheme.sttKey] : []
  const names = [...missingRecognizer, ...(reply.kind === "missing" ? reply.names : [])]
  if (names.length > 0) return { kind: "missing", names }
  const recognizerFailed = scheme.sttKey && scheme.sttName ? failedCheck(checks, scheme.sttKey, scheme.sttName) : undefined
  return recognizerFailed ?? reply
}
