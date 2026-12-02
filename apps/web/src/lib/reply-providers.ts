import type { ReplyProvider } from "./reply-client"

export const DEEPSEEK_KEY = "DEEPSEEK_API_KEY"

export const REPLY_PROVIDERS: { id: ReplyProvider; label: string; summary: string }[] = [
  { id: "deepseek", label: "DeepSeek", summary: "需要 API key，回复快" },
  { id: "claude-os", label: "Claude（OS）", summary: "走 OS 里的 Claude 订阅，不需要 key" },
]

export function replyProviderLabel(id: ReplyProvider): string {
  return REPLY_PROVIDERS.find((provider) => provider.id === id)?.label ?? id
}
