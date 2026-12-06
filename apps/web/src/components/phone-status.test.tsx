import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PhoneLostNotice } from "./phone-status"

describe("PhoneLostNotice", () => {
  it("says the recording stopped by itself and can be dismissed", () => {
    const html = renderToStaticMarkup(<PhoneLostNotice onDismiss={() => {}} />)
    expect(html).toContain("手机已断开，已自动停止录音")
    expect(html).toContain("关闭提示")
  })
})
