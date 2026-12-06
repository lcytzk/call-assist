import { Hono } from "hono"
import { clampLeadIn } from "../local-tts/engine.ts"
import { type SpeakConfig, SpeakError, type SpeakOutput, type SpeakService } from "./service.ts"

const MAX_TEXT = 500

const leadInOf = (body: Record<string, unknown>) => clampLeadIn(body.leadIn)

function parseConfig(body: Record<string, unknown>): Partial<SpeakConfig> {
  const change: Partial<SpeakConfig> = {}
  for (const key of ["enabled", "synthesize", "prewarm", "autoInject"] as const) if (typeof body[key] === "boolean") change[key] = body[key]
  if (typeof body.hold === "boolean") change.hold = body.hold
  else if (body.hold === null) change.hold = undefined
  if (body.strategy === "keep-open" || body.strategy === "per-utterance") change.strategy = body.strategy
  if (typeof body.serial === "string") change.serial = body.serial || undefined
  return change
}

const outputOf = (value: unknown): SpeakOutput => (value === "mac" || value === "mac-virtual-mic" ? value : "phone")

export function speakRoutes(service: SpeakService): Hono {
  const routes = new Hono()

  const textOf = async (body: Record<string, unknown>) => (typeof body.text === "string" ? body.text.trim().slice(0, MAX_TEXT) : "")
  const failure = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    return { body: { error: message }, code: error instanceof SpeakError ? (409 as const) : (502 as const) }
  }

  routes.get("/status", (c) => c.json(service.status))
  routes.put("/config", async (c) => c.json(service.configure(parseConfig((await c.req.json().catch(() => ({}))) as Record<string, unknown>))))
  routes.put("/injection", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { active?: unknown }
    return c.json(service.setInjection(body.active === true))
  })

  routes.post("/synthesize", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const text = await textOf(body)
    if (!text) return c.json({ error: "没有要念的文字" }, 400)
    try {
      return c.json(await service.synthesize(text, leadInOf(body)))
    } catch (error) {
      const { body, code } = failure(error)
      return c.json(body, code)
    }
  })

  routes.get("/audio/:id", (c) => {
    const wav = service.audio(c.req.param("id"))
    return wav ? c.body(new Uint8Array(wav), 200, { "Content-Type": "audio/wav" }) : c.json({ error: "这句语音已经不在了" }, 404)
  })

  routes.post("/play", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    if (typeof body.id !== "string") return c.json({ error: "缺少 id" }, 400)
    const result = await service.play(body.id, outputOf(body.output))
    return c.json(result, result.status === "playing" ? 200 : result.status === "not-found" ? 404 : 409)
  })

  routes.post("/", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const text = await textOf(body)
    if (!text) return c.json({ error: "没有要念的文字" }, 400)
    try {
      const result = await service.speak(text, outputOf(body.output))
      return c.json(result, result.play.status === "playing" ? 200 : 409)
    } catch (error) {
      const { body: payload, code } = failure(error)
      return c.json(payload, code)
    }
  })

  return routes
}
