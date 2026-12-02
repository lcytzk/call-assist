import { BatchError, type UtteranceOptions } from "./types.ts"

export const DEFAULT_TIMEOUT_MS = 45_000
const DETAIL_LIMIT = 200

/** Pulls the human-readable part out of the error shapes the three services use. */
export function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>
    const candidates = [parsed.error_message, parsed.message, (parsed.error as Record<string, unknown> | undefined)?.message, (parsed.detail as Record<string, unknown> | undefined)?.message, parsed.detail]
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate) return candidate.slice(0, DETAIL_LIMIT)
      if (Array.isArray(candidate) && typeof (candidate[0] as { msg?: unknown } | undefined)?.msg === "string") return String((candidate[0] as { msg: string }).msg).slice(0, DETAIL_LIMIT)
    }
  } catch {
    // not JSON: fall through to the raw text
  }
  return body.trim().slice(0, DETAIL_LIMIT)
}

export function httpFailure(service: string, status: number, body: string): BatchError {
  const detail = errorDetail(body)
  const suffix = detail ? `：${detail}` : ""
  if (status === 401 || status === 403) return new BatchError(`${service} 拒绝了密钥（${status}）${suffix}`, true, status)
  if (status === 402) return new BatchError(`${service} 账户余额或额度不足（402）${suffix}`, true, status)
  if (status === 429) return new BatchError(`${service} 请求太频繁或超出限额（429）${suffix}`, false, status)
  if (status >= 500) return new BatchError(`${service} 服务暂时出错（${status}）${suffix}`, false, status)
  return new BatchError(`${service} 返回错误（${status}）${suffix}`, false, status)
}

/** Sends the request and returns the response body as text; network failures and bad statuses become BatchErrors. */
export async function send(service: string, options: UtteranceOptions, url: string, init: RequestInit): Promise<{ status: number; body: string }> {
  const fetchImpl = options.fetch ?? fetch
  let response: Response
  try {
    response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS) })
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
    throw new BatchError(timedOut ? `${service} 请求超时` : `${service} 请求失败：${error instanceof Error ? error.message : String(error)}`, false)
  }
  const body = await response.text()
  if (!response.ok) throw httpFailure(service, response.status, body)
  return { status: response.status, body }
}

export function parseJson(service: string, body: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(body) as unknown
    if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>
  } catch {
    // reported below
  }
  throw new BatchError(`${service} 返回的不是 JSON：${body.slice(0, DETAIL_LIMIT)}`, false)
}

export function blobOf(wav: Buffer): Blob {
  return new Blob([new Uint8Array(wav)], { type: "audio/wav" })
}
