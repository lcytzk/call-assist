import type { ConversationSnapshot } from "./conversation"
import type { ReplyProvider } from "./reply-client"
import { DEEPSEEK_KEY, type Scheme } from "./schemes"

export type Health = { kind: "unknown" } | { kind: "missing"; names: string[] } | { kind: "error"; message: string } | { kind: "ok" }

type Configured = Record<string, boolean> | undefined

export function replyHealth(replyProvider: ReplyProvider, configured: Configured, snapshot: ConversationSnapshot): Health {
  if (!configured) return { kind: "unknown" }
  if (replyProvider === "deepseek" && !configured[DEEPSEEK_KEY]) return { kind: "missing", names: [DEEPSEEK_KEY] }
  const message = snapshot.blocked?.message ?? snapshot.entries.findLast((entry) => entry.replyError)?.replyError
  return message ? { kind: "error", message } : { kind: "ok" }
}

export function schemeHealth(scheme: Scheme, replyProvider: ReplyProvider, configured: Configured, snapshot: ConversationSnapshot): Health {
  const reply = replyHealth(replyProvider, configured, snapshot)
  if (!configured) return reply
  const missingRecognizer = scheme.sttKey && !configured[scheme.sttKey] ? [scheme.sttKey] : []
  const names = [...missingRecognizer, ...(reply.kind === "missing" ? reply.names : [])]
  return names.length > 0 ? { kind: "missing", names } : reply
}
