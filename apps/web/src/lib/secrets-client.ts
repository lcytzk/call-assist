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
