import { describe, expect, it } from "vitest"
import { buildInjectShellCommand, INJECT_DEVICE_JAR } from "./inject-transport.ts"

describe("buildInjectShellCommand", () => {
  const command = buildInjectShellCommand(0x1234abcd)

  it("runs its own jar and scid, never the capture server's", () => {
    expect(command).toContain(`CLASSPATH=${INJECT_DEVICE_JAR}`)
    expect(INJECT_DEVICE_JAR).not.toBe("/data/local/tmp/scrcpy-server.jar")
    expect(command).toContain("scid=1234abcd")
  })

  it("only takes client audio, with the dummy byte so the connection can be proven", () => {
    for (const flag of ["client_audio=true", "video=false", "audio=false", "control=false", "send_dummy_byte=true", "tunnel_forward=true"]) {
      expect(command).toContain(flag)
    }
    expect(command).toMatch(/Server 4\.1 /)
  })
})
