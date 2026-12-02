export async function saveSecret(name: string, value: string): Promise<void> {
  const response = await fetch("/api/secrets", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, value }),
  })
  if (response.ok) return
  const body = (await response.json().catch(() => null)) as {
    error?: string
  } | null
  throw new Error(body?.error ?? `保存失败（HTTP ${response.status}）`)
}

export type ModelCheckResponse = { ok: true; detail: string; latencyMs?: number } | { ok: false; reason: string; short: string }
export type KeyCheckResponse =
  | { ok: true; detail: string; latencyMs?: number; models?: Record<string, ModelCheckResponse> }
  | { status?: never; ok: false; reason: string; configured: boolean; models?: Record<string, ModelCheckResponse> }

export async function checkSecret(name: string): Promise<KeyCheckResponse> {
  const response = await fetch("/api/secrets/check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) return { ok: false, reason: `检测失败（HTTP ${response.status}）`, configured: true }
  return (await response.json()) as KeyCheckResponse
}
