export type DashscopeRegion = "intl" | "cn"

export const DASHSCOPE_REGIONS: Record<DashscopeRegion, { url: string; label: string }> = {
  intl: { url: "wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime", label: "国际（新加坡）" },
  cn: { url: "wss://dashscope.aliyuncs.com/api-ws/v1/realtime", label: "中国大陆（北京）" },
}

export const DASHSCOPE_REGION_ORDER: DashscopeRegion[] = ["intl", "cn"]

export function parseDashscopeRegion(value: string | undefined): DashscopeRegion | undefined {
  return value === "intl" || value === "cn" ? value : undefined
}

export interface DashscopeErrorDetail {
  type?: string
  code?: string
  message?: string
}

export interface DashscopeFailure {
  text: string
  /** A few words for a status line. */
  short: string
  verdict: "fatal" | "retry" | "show"
  minDelayMs?: number
}

const MESSAGE_LIMIT = 200
const ACCOUNT_BLOCKED = /AllocationQuota|FreeTier|insufficient|balance|OUT_OF_SERVICE/i
const TRANSIENT = /throttling|rate.?limit|internal.?error|service.?unavailable|timeout|busy/i
const REFUSED = /invalid.?api.?key|unauthorized|forbidden|access.?denied|model.?not.?found|quota|not.?activated|unpurchased/i

/** Server errors arrive as `{type:"error",error:{...}}` or, for account problems, as a bare `{code,message}` with no `type`. */
export function parseErrorFrame(frame: unknown): DashscopeErrorDetail | undefined {
  const { type, code, error } = (frame ?? {}) as { type?: unknown; code?: unknown; error?: unknown }
  if (type === "error") return (typeof error === "object" && error ? error : frame) as DashscopeErrorDetail
  if (type === undefined && typeof code === "string") return frame as DashscopeErrorDetail
  return undefined
}

export function classifyDashscopeError({ type, code, message }: DashscopeErrorDetail): DashscopeFailure {
  const label = code ?? type ?? "未知"
  const detail = (message ?? "").slice(0, MESSAGE_LIMIT)
  if (code === "Arrearage") return { text: "阿里云账户欠费或没有可用余额（Arrearage）：到阿里云控制台「费用与成本」充值或检查账户状态后再试", short: "欠费（Arrearage）", verdict: "fatal" }
  if (ACCOUNT_BLOCKED.test(label)) return { text: `阿里云账户额度不可用（${label}）：${detail}`, short: label, verdict: "fatal" }
  if (TRANSIENT.test(`${type} ${code}`)) return { text: `阿里云服务暂时出错（${label}）：${detail}`, short: label, verdict: "retry", minDelayMs: 3000 }
  if (REFUSED.test(`${type} ${code} ${message}`)) return { text: `阿里云拒绝了请求（${label}）：${detail}`, short: label, verdict: "fatal" }
  return { text: `阿里云返回错误（${label}）：${detail}`, short: label, verdict: "show" }
}
