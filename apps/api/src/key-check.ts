import WebSocket from "ws"
import { classifyDashscopeError, DASHSCOPE_REGIONS, DASHSCOPE_REGION_ORDER, type DashscopeErrorDetail, type DashscopeRegion, parseErrorFrame } from "./stt/dashscope.ts"
import { QWEN_MODEL, qwenSessionConfig } from "./stt/qwen.ts"
import { LIVETRANSLATE_MODEL, livetranslateSessionConfig } from "./stt/qwen-livetranslate.ts"

/** One model of a key that serves several, since an account can be blocked for one and fine for another. */
export type ModelCheck = { ok: true; detail: string; latencyMs?: number } | { ok: false; reason: string; short: string }

export type KeyCheckResult =
  | { ok: true; detail: string; region?: DashscopeRegion; latencyMs?: number; models?: Record<string, ModelCheck> }
  | { ok: false; reason: string; configured: boolean; models?: Record<string, ModelCheck> }

export type RealtimeProbe = { kind: "ready"; latencyMs?: number } | ({ kind: "refused" } & DashscopeErrorDetail) | { kind: "rejected"; status: number; body: string } | { kind: "failed"; message: string }

export interface KeyCheckDeps {
  fetch: typeof fetch
  probeRealtime: (url: string, apiKey: string, timeoutMs: number, sessionUpdate: object) => Promise<RealtimeProbe>
  timeoutMs: number
}

const CURRENCY_SYMBOLS: Record<string, string> = { CNY: "¥", USD: "$" }
const PROVIDER_MESSAGE_LIMIT = 160

const failure = (reason: string, configured = true): KeyCheckResult => ({ ok: false, reason, configured })

export async function checkKey(name: string, apiKey: string | undefined, deps: KeyCheckDeps): Promise<KeyCheckResult> {
  if (!apiKey) return failure("未配置", false)
  switch (name) {
    case "DASHSCOPE_API_KEY":
      return checkDashscope(apiKey, deps)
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

const DASHSCOPE_MODELS = [
  { id: "qwen-livetranslate", name: "同传", model: LIVETRANSLATE_MODEL, session: livetranslateSessionConfig() },
  { id: "qwen", name: "纯识别", model: QWEN_MODEL, session: qwenSessionConfig("ja") },
] as const

type DashscopeModel = (typeof DASHSCOPE_MODELS)[number]

const probeModel = (deps: KeyCheckDeps, apiKey: string, region: DashscopeRegion, { model, session }: DashscopeModel) =>
  deps.probeRealtime(`${DASHSCOPE_REGIONS[region].url}?model=${model}`, apiKey, deps.timeoutMs, { type: "session.update", session })

function formatLatency(latencyMs: number | undefined): string {
  return latencyMs !== undefined ? ` · ${latencyMs} ms` : ""
}

function modelResult(probe: RealtimeProbe, region: DashscopeRegion): ModelCheck {
  switch (probe.kind) {
    case "ready":
      return { ok: true, detail: `可用 · ${DASHSCOPE_REGIONS[region].label}${formatLatency(probe.latencyMs)}`, latencyMs: probe.latencyMs }
    case "refused": {
      const { text, short } = classifyDashscopeError(probe)
      return { ok: false, reason: text, short }
    }
    case "rejected": {
      const code = errorCodeOf(probe.body)
      return { ok: false, reason: `${DASHSCOPE_REGIONS[region].label}站拒绝了连接（HTTP ${probe.status}${code ? ` ${code}` : ""}）`, short: `HTTP ${probe.status}${code ? ` ${code}` : ""}` }
    }
    case "failed":
      return { ok: false, reason: probe.message, short: probe.message }
  }
}

/** The region is found with the first model (a 401 there means the other region); every model is then tried in it. */
async function checkDashscope(apiKey: string, deps: KeyCheckDeps): Promise<KeyCheckResult> {
  const rejections: string[] = []
  for (const region of DASHSCOPE_REGION_ORDER) {
    const [first, ...others] = DASHSCOPE_MODELS
    const firstProbe = await probeModel(deps, apiKey, region, first)
    if (firstProbe.kind === "failed") return failure(unreachable(new URL(DASHSCOPE_REGIONS[region].url).host, firstProbe.message))
    if (firstProbe.kind === "rejected" && firstProbe.status === 401) {
      rejections.push(errorCodeOf(firstProbe.body) ?? "HTTP 401")
      continue
    }
    const models: Record<string, ModelCheck> = { [first.id]: modelResult(firstProbe, region) }
    for (const model of others) models[model.id] = modelResult(await probeModel(deps, apiKey, region, model), region)
    return summarizeModels(region, models)
  }
  return failure(`两个地域都不认这个 key（${[...new Set(rejections)].join("、")}）`)
}

function summarizeModels(region: DashscopeRegion, models: Record<string, ModelCheck>): KeyCheckResult {
  const checks = DASHSCOPE_MODELS.map((model) => ({ name: model.name, check: models[model.id] }))
  const usable = checks.some(({ check }) => check.ok)
  const latencies = checks.map(({ check }) => (check.ok ? check.latencyMs : undefined)).filter((ms): ms is number => ms !== undefined)
  const latencyMs = latencies.length > 0 ? Math.round(latencies.reduce((sum, ms) => sum + ms, 0) / latencies.length) : undefined
  if (checks.every(({ check }) => check.ok)) return { ok: true, detail: `可用 · ${DASHSCOPE_REGIONS[region].label}${formatLatency(latencyMs)}`, region, latencyMs, models }
  const line = checks.map(({ name, check }) => `${name} ${check.ok ? "可用" : check.short}`).join(" · ")
  return usable ? { ok: true, detail: `${line} · ${DASHSCOPE_REGIONS[region].label}${formatLatency(latencyMs)}`, region, latencyMs, models } : { ok: false, reason: line, configured: true, models }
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

function errorCodeOf(body: string): string | undefined {
  const json = parseJson(body) as { code?: unknown; error?: { code?: unknown } } | undefined
  const code = json?.code ?? json?.error?.code
  return typeof code === "string" ? code : undefined
}

function providerMessage(body: string): string {
  const json = parseJson(body) as { detail?: { message?: unknown } | string; error?: { message?: unknown } | string; message?: unknown; error_message?: unknown } | undefined
  const candidate = [json?.detail, json?.error, json?.message, json?.error_message].map((value) => (typeof value === "object" && value ? (value as { message?: unknown }).message : value)).find((value) => typeof value === "string")
  const text = (candidate as string | undefined) ?? body
  return text ? `：${text.slice(0, PROVIDER_MESSAGE_LIMIT)}` : ""
}

const ACCEPTANCE_WINDOW_MS = 3000
const SILENCE_100_MS_BASE64 = Buffer.alloc(3200).toString("base64")

/**
 * `session.created` only proves the key opens a socket; an account in arrears is refused afterwards,
 * when the session is configured and audio arrives, so a short silent session is played before calling the key usable.
 */
export function probeRealtime(url: string, apiKey: string, timeoutMs: number, sessionUpdate: object, acceptanceWindowMs = ACCEPTANCE_WINDOW_MS): Promise<RealtimeProbe> {
  return new Promise((resolve) => {
    const startedAt = Date.now()
    let latencyMs: number | undefined
    let ws: WebSocket | undefined
    let timer = setTimeout(() => settle({ kind: "failed", message: "超时" }), timeoutMs)
    const settle = (probe: RealtimeProbe) => {
      clearTimeout(timer)
      ws?.removeAllListeners()
      ws?.on("error", () => {})
      ws?.terminate()
      resolve(probe)
    }
    try {
      ws = new WebSocket(url, { headers: { Authorization: `Bearer ${apiKey}`, "OpenAI-Beta": "realtime=v1" }, handshakeTimeout: timeoutMs })
    } catch (error) {
      settle({ kind: "failed", message: errorText(error) })
      return
    }
    const socket = ws
    const startSilentSession = () => {
      latencyMs = Math.max(0, Date.now() - startedAt)
      clearTimeout(timer)
      socket.send(JSON.stringify(sessionUpdate))
      socket.send(JSON.stringify({ type: "input_audio_buffer.append", audio: SILENCE_100_MS_BASE64 }))
      timer = setTimeout(() => settle({ kind: "ready", latencyMs }), acceptanceWindowMs)
    }
    socket.on("message", (data) => {
      const frame = parseJson(data.toString())
      const refusal = parseErrorFrame(frame)
      if (refusal) settle({ kind: "refused", ...refusal })
      else if ((frame as { type?: string } | undefined)?.type === "session.created") startSilentSession()
    })
    socket.on("unexpected-response", (_request, response) => {
      const chunks: Buffer[] = []
      const finish = () => settle({ kind: "rejected", status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8").slice(0, 500) })
      response.on("data", (chunk: Buffer) => chunks.push(chunk))
      response.on("end", finish)
      response.on("error", finish)
    })
    socket.on("error", (error) => settle({ kind: "failed", message: errorText(error) }))
    socket.on("close", () => settle({ kind: "failed", message: "连接被关闭" }))
  })
}
