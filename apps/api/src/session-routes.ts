import { Hono } from "hono"
import { createReadStream, statSync } from "node:fs"
import { Readable } from "node:stream"
import type { SessionStore } from "./session-store.ts"

export function sessionRoutes(store: SessionStore): Hono {
  const routes = new Hono()

  routes.get("/", (c) => c.json(store.list()))

  routes.get("/:id", (c) => {
    const session = store.get(c.req.param("id"))
    return session ? c.json(session) : c.json({ error: "not found" }, 404)
  })

  routes.get("/:id/transcript", (c) => {
    const entries = store.transcript(c.req.param("id"))
    return entries ? c.json(entries) : c.json({ error: "not found" }, 404)
  })

  routes.get("/:id/audio", (c) => {
    const id = c.req.param("id")
    const session = store.get(id)
    const path = store.audioPath(id)
    if (!session || !path) return c.json({ error: "not found" }, 404)
    if (session.recording || session.processing) return c.json({ error: "still recording" }, 409)

    const size = statSync(path).size
    const headers = new Headers({ "Content-Type": "audio/wav", "Accept-Ranges": "bytes" })
    if (c.req.query("download") === "1") headers.set("Content-Disposition", `attachment; filename="call-assist-${id}.wav"`)

    const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header("range") ?? "")
    let start = 0
    let end = size - 1
    let status: 200 | 206 = 200
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1])
        if (range[2]) end = Math.min(end, Number(range[2]))
      } else {
        start = Math.max(0, size - Number(range[2]))
      }
      if (start > end || start >= size) {
        headers.set("Content-Range", `bytes */${size}`)
        return new Response(null, { status: 416, headers })
      }
      status = 206
      headers.set("Content-Range", `bytes ${start}-${end}/${size}`)
    }
    headers.set("Content-Length", String(end - start + 1))
    const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream
    return new Response(body, { status, headers })
  })

  routes.delete("/:id", (c) => {
    const result = store.delete(c.req.param("id"))
    if (result === "missing") return c.json({ error: "not found" }, 404)
    if (result === "busy") return c.json({ error: "recording in progress" }, 409)
    return c.json({ deleted: true })
  })

  return routes
}
