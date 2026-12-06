import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { MicCallButton } from "./call-header"

const noop = () => {}
const render = (muted: boolean, injection: Parameters<typeof MicCallButton>[0]["injection"]) => renderToStaticMarkup(<MicCallButton muted={muted} onToggle={noop} injection={injection} />)

describe("MicCallButton", () => {
  it("says the voice is going into the call, and how the connection is", () => {
    const html = render(false, { kind: "connected" })
    expect(html).toContain("电脑麦克风：开")
    expect(html).toContain("已接入")
    expect(html).not.toContain("电脑麦克风：关")
  })

  it("says it is muted, with the other states of the connection", () => {
    expect(render(true, { kind: "idle" })).toContain("电脑麦克风：关")
    expect(render(true, { kind: "idle" })).toContain("未在通话")
    expect(render(false, { kind: "connecting" })).toContain("接入中")
  })

  it("keeps the reason of an error in the tooltip", () => {
    const html = render(false, { kind: "error", message: "没有已连接的手机" })
    expect(html).toContain("出错")
    expect(html).toContain('title="没有已连接的手机"')
  })
})
