import { Hono } from "hono"
import { audioDevicesResponse, helperInstalled, listAudioDevices, listMacApps, type RunHelper, DEFAULT_APP_BUNDLE_PREFIX } from "./helper.ts"
import type { VirtualMic } from "./virtual-mic.ts"

const NOT_INSTALLED = "还没有装 mac-tap 助手：在终端运行 app 目录下的 mac-tap/setup.sh"

export interface MacRoutesDeps {
  appRoot: string
  run: RunHelper
  virtualMic: VirtualMic
}

export function macRoutes({ appRoot, run, virtualMic }: MacRoutesDeps): Hono {
  const routes = new Hono()

  routes.get("/mac-apps", async (c) => {
    if (!helperInstalled(appRoot)) return c.json({ error: NOT_INSTALLED, apps: [] }, 503)
    try {
      return c.json({ apps: await listMacApps(run), defaultBundlePrefix: DEFAULT_APP_BUNDLE_PREFIX })
    } catch (error) {
      return c.json({ error: (error as Error).message, apps: [] }, 502)
    }
  })

  routes.get("/audio-devices", async (c) => {
    if (!helperInstalled(appRoot)) return c.json({ error: NOT_INSTALLED }, 503)
    try {
      return c.json(audioDevicesResponse(await listAudioDevices(run)))
    } catch (error) {
      return c.json({ error: (error as Error).message }, 502)
    }
  })

  routes.get("/virtual-mic", (c) => c.json(virtualMic.status))
  routes.put("/virtual-mic", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    virtualMic.configure({
      ...(typeof body.micUid === "string" ? { micUid: body.micUid || undefined } : {}),
      ...(typeof body.outUid === "string" ? { outUid: body.outUid || undefined } : {}),
    })
    if (body.active === false) virtualMic.stop()
    return c.json(body.active === true ? await virtualMic.start() : virtualMic.status)
  })

  return routes
}
