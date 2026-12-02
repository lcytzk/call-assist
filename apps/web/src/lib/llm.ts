// The page's way to a model: the OS runs the local Claude and answers on this app's own host.
// Never start `claude` from the app; the OS owns the flags, limits and the user's model choice.

export type LlmEffort = "low" | "medium" | "high" | "xhigh" | "max"

export interface LlmOptions {
  system?: string
  /** A JSON Schema: the answer then carries `json` that fits it. */
  schema?: Record<string, unknown>
  /** Leave out to use the app's setting (ModelSettings) and then the OS default. */
  model?: string
  effort?: LlmEffort
  timeoutSeconds?: number
}

export interface LlmAnswer<T = unknown> {
  text: string
  json?: T
  model: string
  effort: LlmEffort
  durationMs: number
}

export type LlmErrorCode = "cli_missing" | "not_logged_in" | "timeout" | "busy" | "bad_output" | "bad_request" | "failed"

export class LlmError extends Error {
  code: LlmErrorCode
  constructor(code: LlmErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

const LLM_URL = "/_os/llm"

function failure(body: unknown, status: number): LlmError {
  const error = (body as { error?: { code?: LlmErrorCode; message?: string } } | null)?.error
  return new LlmError(error?.code ?? "failed", error?.message ?? `request failed (${status})`)
}

/** One model call; one per user action, never one to check another. */
export async function ask<T = unknown>(prompt: string, options: LlmOptions = {}, signal?: AbortSignal): Promise<LlmAnswer<T>> {
  const res = await fetch(LLM_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt, ...options }),
    signal,
  })
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.ok) throw failure(body, res.status)
  return body as LlmAnswer<T>
}

/** Like `ask`, with the text as it arrives; resolves with the whole answer. */
export async function askStream<T = unknown>(
  prompt: string,
  onDelta: (text: string) => void,
  options: LlmOptions = {},
  signal?: AbortSignal,
): Promise<LlmAnswer<T>> {
  const res = await fetch(LLM_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt, ...options, stream: true }),
    signal,
  })
  if (!res.ok || !res.body) throw failure(await res.json().catch(() => null), res.status)

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    for (let end = buffer.indexOf("\n\n"); end !== -1; end = buffer.indexOf("\n\n")) {
      const block = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      const event = /^event: (.*)$/m.exec(block)?.[1]
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "null")
      if (event === "delta") onDelta(data.text)
      else if (event === "done") return data as LlmAnswer<T>
      else if (event === "error") throw failure(data, 502)
    }
  }
  throw new LlmError("failed", "the stream ended without an answer")
}

export interface ModelSettings {
  models: { id: string; label: string; hint: string }[]
  efforts: LlmEffort[]
  default: { model: string; effort: LlmEffort }
  /** What this app overrides; a missing field follows the OS default. */
  app: { model?: string; effort?: LlmEffort }
}

export async function getModelSettings(): Promise<ModelSettings> {
  const res = await fetch(`${LLM_URL}/settings`)
  if (!res.ok) throw failure(await res.json().catch(() => null), res.status)
  return res.json()
}

/** `null` takes a field back to the OS default. */
export async function setModelSettings(change: { model?: string | null; effort?: LlmEffort | null }): Promise<ModelSettings> {
  const res = await fetch(`${LLM_URL}/settings`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(change),
  })
  if (!res.ok) throw failure(await res.json().catch(() => null), res.status)
  return res.json()
}
