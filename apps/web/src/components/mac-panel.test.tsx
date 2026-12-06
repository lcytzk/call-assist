import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { CallModeGroup, VirtualMicGroup, type VirtualMicProps } from "./mac-panel"
import { SpeakSection } from "./speak-panel"
import { DEFAULT_SPEAK_SETTINGS } from "@/lib/speak-settings"

const noop = () => {}
const mac = { apps: [], selected: undefined, onSelect: noop, onRefresh: noop, loading: false, error: undefined, status: { tone: "idle" as const, text: "" } }
const speakProps = { enabled: true, onEnabledChange: noop, settings: DEFAULT_SPEAK_SETTINGS, onSettingsChange: noop, status: undefined, error: undefined, onStatus: noop, model: "deepseek" as const, onModelChange: noop, modelStatus: { tone: "ok" as const, text: "可用" }, glossaryCount: 0 }

describe("CallModeGroup", () => {
  it("shows no Mac app rows in phone mode and cannot be changed while recording", () => {
    const html = renderToStaticMarkup(<CallModeGroup recording={false} value={{ mode: "phone", onModeChange: noop, mac }} />)
    expect(html).toContain("手机（USB）")
    expect(html).toContain("Mac 上的 app")
    expect(html).not.toContain("对方声音来自")
    expect(renderToStaticMarkup(<CallModeGroup recording value={{ mode: "phone", onModeChange: noop, mac }} />)).toContain("disabled")
  })

  it("lists the Mac apps in Mac mode", () => {
    const apps = [{ bundleId: "jp.co.rakuten.link", name: "楽天 Link", pids: [1], outputting: true }]
    const html = renderToStaticMarkup(<CallModeGroup recording={false} value={{ mode: "mac", onModeChange: noop, mac: { ...mac, apps, selected: "jp.co.rakuten.link" } }} />)
    expect(html).toContain("对方声音来自")
    expect(html).toContain("楽天 Link · 正在出声")
  })
})

describe("CallModeGroup 的「Mac 麦克风送进通话」", () => {
  const micToCall = { on: false, onChange: noop, deviceName: "AirPods 麦克风" }
  const group = (mode: "phone" | "mac", recording = false) => renderToStaticMarkup(<CallModeGroup recording={recording} value={{ mode, onModeChange: noop, mac, micToCall }} />)

  it("is a phone-mode switch: shown on the phone, hidden in Mac mode", () => {
    expect(group("phone")).toContain("Mac 麦克风送进通话")
    expect(group("mac")).not.toContain("Mac 麦克风送进通话")
  })

  it("is not in the group at all when the page does not offer it, so the group is as before", () => {
    expect(renderToStaticMarkup(<CallModeGroup recording={false} value={{ mode: "phone", onModeChange: noop, mac }} />)).not.toContain("送进通话")
  })

  it("asks for a headset, names the input device, and can be changed while recording", () => {
    const html = group("phone", true)
    expect(html).toContain("请戴耳机，免得对方听到回声")
    expect(html).toContain("当前输入：AirPods 麦克风")
    const row = /<label[^>]*>(?:(?!<\/label>).)*Mac 麦克风送进通话(?:(?!<\/label>).)*<\/label>/s.exec(html)?.[0] ?? ""
    expect(row).not.toMatch(/ disabled=|data-disabled=/)
  })
})

describe("SpeakSection by call mode", () => {
  it("offers the phone outputs and injection rows on the phone", () => {
    const html = renderToStaticMarkup(<SpeakSection {...speakProps} mode="phone" />)
    expect(html).toContain("注入方式")
    expect(html).toContain("检测到通话自动开始")
    expect(html).not.toContain("Mac 虚拟麦克风")
  })

  it("offers the virtual microphone and hides injection on the Mac", () => {
    const html = renderToStaticMarkup(<SpeakSection {...speakProps} mode="mac" />)
    expect(html).toContain("Mac 虚拟麦克风")
    expect(html).toContain("Mac 本机播放")
    expect(html).not.toContain("注入方式")
    expect(html).not.toContain("检测到通话自动开始")
  })
})

describe("VirtualMicGroup", () => {
  const base: VirtualMicProps = { devices: undefined, error: undefined, status: undefined, micUid: undefined, outUid: undefined, active: false, onMicChange: noop, onOutChange: noop, onActiveChange: noop, onRefresh: noop }

  it("shows the install command when BlackHole is missing", () => {
    const devices = { inputs: [], outputs: [], virtualMic: { installed: false, installCommand: "brew install --cask blackhole-2ch", message: "需要安装 BlackHole" } }
    const html = renderToStaticMarkup(<VirtualMicGroup value={{ ...base, devices }} />)
    expect(html).toContain("需要安装 BlackHole")
    expect(html).toContain("brew install --cask blackhole-2ch")
  })

  it("says plainly when there is no microphone", () => {
    const devices = { inputs: [], outputs: [], virtualMic: { installed: true, uid: "bh", name: "BlackHole 2ch", installCommand: "x" } }
    const html = renderToStaticMarkup(<VirtualMicGroup value={{ ...base, devices }} />)
    expect(html).toContain("没有麦克风")
    expect(html).toContain("楽天 Link 的麦克风选 BlackHole 2ch，扬声器选耳机")
  })
})
