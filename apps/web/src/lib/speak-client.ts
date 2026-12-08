import type { PlayResult, SpeakConfig, SpeakOutput, SpeakStatus, Synthesized } from "@api/speak/types"

async function call<T>(path: string, method: string, body?: object): Promise<T> {
  const response = await fetch(`/api/speak${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = (await response.json().catch(() => ({}))) as T & { error?: string }
  if (!response.ok && !("status" in data && typeof data.status === "string")) throw new Error(data.error ?? `请求失败（${response.status}）`)
  return data
}

export const speakClient = {
  status: () => call<SpeakStatus>("/status", "GET"),
  configure: (config: Partial<Omit<SpeakConfig, "hold">> & { hold?: boolean | null }) => call<SpeakStatus>("/config", "PUT", config),
  /** The page is going away: let the engine go even though the request that started it cannot finish. */
  letGo: () =>
    void fetch("/api/speak/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hold: false }),
      keepalive: true,
    }).catch(() => {}),
  setInjection: (active: boolean) => call<SpeakStatus>("/injection", "PUT", { active }),
  synthesize: (text: string, leadIn?: number) => call<Synthesized>("/synthesize", "POST", { text, leadIn }),
  play: (id: string, output: SpeakOutput) => call<PlayResult>("/play", "POST", { id, output }),
}
