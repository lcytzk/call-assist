import { describe, expect, it } from "vitest"
import { fakeSpawn } from "./fake-child.ts"
import { macRoutes } from "./routes.ts"
import { VirtualMic } from "./virtual-mic.ts"

const apps = [{ pid: 7, bundleId: "jp.co.rakuten.link", name: "Rakuten Link", outputting: true }]
const devices = [{ uid: "spk", name: "Speakers", inputs: 0, outputs: 2, sampleRate: 48000 }]

function routes(installed = true) {
  const run = async (args: string[]) => JSON.stringify(args[0] === "list-apps" ? apps : devices)
  const { spawnFn } = fakeSpawn()
  const virtualMic = new VirtualMic({ helper: "/h", run, spawnFn })
  process.env.MAC_TAP_PATH = installed ? import.meta.filename : "/nonexistent/mac-tap"
  return macRoutes({ appRoot: "/app", run, virtualMic })
}

describe("mac routes", () => {
  it("lists apps and devices from the helper", async () => {
    const app = routes()
    expect(await (await app.request("/mac-apps")).json()).toMatchObject({ apps: [{ bundleId: "jp.co.rakuten.link", outputting: true }], defaultBundlePrefix: "jp.co.rakuten" })
    expect(await (await app.request("/audio-devices")).json()).toMatchObject({ virtualMic: { installed: false, installCommand: "brew install --cask blackhole-2ch" } })
  })

  it("says how to build the helper when it is missing", async () => {
    const response = await routes(false).request("/mac-apps")
    expect(response.status).toBe(503)
    expect((await response.json()).error).toContain("mac-tap/setup.sh")
  })

  it("reports the virtual mic status and refuses to start without a microphone", async () => {
    const app = routes()
    const response = await app.request("/virtual-mic", { method: "PUT", body: JSON.stringify({ active: true }) })
    expect(await response.json()).toMatchObject({ state: "error", message: "需要安装 BlackHole" })
  })
})
