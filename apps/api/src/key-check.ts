export type KeyCheckResult = { ok: true; detail: string; latencyMs?: number } | { ok: false; reason: string; configured: boolean }

export interface KeyCheckDeps {
  fetch: typeof fetch
  timeoutMs: number
}

const CURRENCY_SYMBOLS: Record<string, string> = { CNY: "¥", USD: "$" }
const PROVIDER_MESSAGE_LIMIT = 160

const failure = (reason: string, configured = true): KeyCheckResult => ({ ok: false, reason, configured })

export async function checkKey(name: string, apiKey: string | undefined, deps: KeyCheckDeps): Promise<KeyCheckResult> {
  if (!apiKey) return failure("未配置", false)
  switch (name) {
    case "DEEPSEEK_API_KEY":
      return checkDeepseek(apiKey, deps)
    case "ELEVENLABS_API_KEY":
      return checkElevenLabs(apiKey, deps)
    case "SONIOX_API_KEY":
      return checkSoniox(apiKey, deps)
    default:
      return failure("不支持的密钥名")
  }
}

function formatLatency(latencyMs: number | undefined): string {
  return latencyMs !== undefined ? ` · ${latencyMs} ms` : ""
}

async function checkDeepseek(apiKey: string, deps: KeyCheckDeps): Promise<KeyCheckResult> {
  const outcome = await request(deps, "https://api.deepseek.com/user/balance", { Authorization: `Bearer ${apiKey}` })
  if (outcome.kind === "failed") return failure(outcome.message)
  if (outcome.status === 401) return failure("key 无效")
  if (outcome.status === 402) return failure(`余额不足${providerMessage(outcome.body)}`)
  if (outcome.status !== 200) return failure(`DeepSeek 返回 HTTP ${outcome.status}${providerMessage(outcome.body)}`)
  const body = outcome.json as { is_available?: boolean; balance_infos?: { currency?: string; total_balance?: string }[] } | undefined
  const amount = formatBalances(body?.balance_infos ?? [])
  if (body?.is_available === false) return failure(`余额不足${amount ? `（${amount}）` : ""}`)
  return { ok: true, detail: `${amount ? `可用 · 余额 ${amount}` : "可用"}${formatLatency(outcome.latencyMs)}`, latencyMs: outcome.latencyMs }
}

/** DeepSeek lists one entry per currency in no fixed order, and most accounts hold only one of them. */
function formatBalances(infos: { currency?: string; total_balance?: string }[]): string | undefined {
  const amounts = infos.filter((info) => info.total_balance).map((info) => ({ text: `${CURRENCY_SYMBOLS[info.currency ?? ""] ?? `${info.currency ?? ""} `}${info.total_balance}`, empty: Number(info.total_balance) === 0 }))
  const funded = amounts.filter((amount) => !amount.empty)
  return (funded.length > 0 ? funded : amounts.slice(0, 1)).map((amount) => amount.text).join(" / ") || undefined
}

async function checkElevenLabs(apiKey: string, deps: KeyCheckDeps): Promise<KeyCheckResult> {
  const outcome = await request(deps, "https://api.elevenlabs.io/v1/user", { "xi-api-key": apiKey })
  if (outcome.kind === "failed") return failure(outcome.message)
  if (outcome.status === 200) return { ok: true, detail: `可用${formatLatency(outcome.latencyMs)}`, latencyMs: outcome.latencyMs }
  const status = elevenLabsStatus(outcome.json)
  if (status === "invalid_api_key") return failure("key 无效")
  if (status === "quota_exceeded") return failure(`额度用完（quota_exceeded）${providerMessage(outcome.body)}`)
  if ((outcome.status === 401 || outcome.status === 403) && /missing_permissions?/.test(outcome.body)) {
    return { ok: true, detail: `key 有效（无读取账户权限，识别权限以实际使用为准）${formatLatency(outcome.latencyMs)}`, latencyMs: outcome.latencyMs }
  }
  return failure(`ElevenLabs 返回 HTTP ${outcome.status}${providerMessage(outcome.body)}`)
}

async function checkSoniox(apiKey: string, deps: KeyCheckDeps): Promise<KeyCheckResult> {
  const outcome = await request(deps, "https://api.soniox.com/v1/models", { Authorization: `Bearer ${apiKey}` })
  if (outcome.kind === "failed") return failure(outcome.message)
  if (outcome.status === 200) return { ok: true, detail: `可用${formatLatency(outcome.latencyMs)}`, latencyMs: outcome.latencyMs }
  if (outcome.status === 401) return failure("key 无效")
  if (outcome.status === 402) return failure(`余额或预算用完（${sonioxErrorType(outcome.json) ?? "HTTP 402"}）${providerMessage(outcome.body)}`)
  return failure(`Soniox 返回 HTTP ${outcome.status}${providerMessage(outcome.body)}`)
}

type RequestOutcome = { kind: "response"; status: number; body: string; json: unknown; latencyMs: number } | { kind: "failed"; message: string }

async function request(deps: KeyCheckDeps, url: string, headers: Record<string, string>): Promise<RequestOutcome> {
  const startedAt = Date.now()
  try {
    const response = await deps.fetch(url, { headers, signal: AbortSignal.timeout(deps.timeoutMs) })
    const body = (await response.text()).slice(0, 2000)
    return { kind: "response", status: response.status, body, json: parseJson(body), latencyMs: Math.max(0, Date.now() - startedAt) }
  } catch (error) {
    return { kind: "failed", message: unreachable(new URL(url).host, errorText(error)) }
  }
}

function unreachable(host: string, message: string): string {
  return `连不上 ${host}：${message}`
}

function errorText(error: unknown): string {
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return "超时"
  const cause = error instanceof Error ? (error as { cause?: { message?: string } }).cause?.message : undefined
  return cause ?? (error instanceof Error ? error.message : String(error))
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function elevenLabsStatus(json: unknown): string | undefined {
  const detail = (json as { detail?: unknown } | undefined)?.detail
  return typeof detail === "object" && detail !== null ? String((detail as { status?: unknown }).status ?? "") : undefined
}

function sonioxErrorType(json: unknown): string | undefined {
  const type = (json as { error_type?: unknown } | undefined)?.error_type
  return typeof type === "string" ? type : undefined
}

function providerMessage(body: string): string {
  const json = parseJson(body) as { detail?: { message?: unknown } | string; error?: { message?: unknown } | string; message?: unknown; error_message?: unknown } | undefined
  const candidate = [json?.detail, json?.error, json?.message, json?.error_message].map((value) => (typeof value === "object" && value ? (value as { message?: unknown }).message : value)).find((value) => typeof value === "string")
  const text = (candidate as string | undefined) ?? body
  return text ? `：${text.slice(0, PROVIDER_MESSAGE_LIMIT)}` : ""
}
