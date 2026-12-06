import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { CallModeGroup, VirtualMicGroup, type VirtualMicProps } from "./mac-panel"
import { SpeakSection } from "./speak-panel"
import { DEFAULT_SPEAK_SETTINGS } from "@/lib/speak-settings"

const noop = () => {}
const mac = { apps: [], selected: undefined, onSelect: noop, onRefresh: noop, loading: false, error: undefined, status: { tone: "idle" as const, text: "" } }
const engineStatus = (state: string) => ({ config: {}, engine: { state }, call: { state: "idle" }, injection: { state: "off" } }) as never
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

describe("SpeakSection 里的 Mac 麦克风提示", () => {
  const phone = (settings = DEFAULT_SPEAK_SETTINGS, micDeviceName?: string) => renderToStaticMarkup(<SpeakSection {...speakProps} settings={settings} micDeviceName={micDeviceName} mode="phone" />)

  it("warns that the phone's own microphone is replaced and asks for a headset with the device name, for 整通", () => {
    const html = phone({ ...DEFAULT_SPEAK_SETTINGS, strategy: "keep-open" }, "AirPods 麦克风")
    expect(html).toContain("通话中手机自己的麦克风会被替换，你的声音只走 Mac 麦克风")
    expect(html).toContain("请戴耳机，免得对方听到回声 · 当前输入：AirPods 麦克风")
  })

  it("says the phone microphone stays in use between lines for 按句, without the warning", () => {
    const html = phone({ ...DEFAULT_SPEAK_SETTINGS, strategy: "per-utterance" })
    expect(html).not.toContain("通话中手机自己的麦克风会被替换")
    expect(html).toContain("不送 Mac 麦克风")
  })

  it("has no Mac microphone switch in 通话方式 any more, and shows nothing about it on the Mac", () => {
    expect(renderToStaticMarkup(<CallModeGroup recording={false} value={{ mode: "phone", onModeChange: noop, mac }} />)).not.toContain("送进通话")
    expect(renderToStaticMarkup(<SpeakSection {...speakProps} mode="mac" />)).not.toContain("Mac 麦克风")
  })
})

describe("SpeakSection 的按需载入", () => {
  it("ignores 预热引擎 and shows the engine as not loaded while on, and changes nothing while off", () => {
    const on = renderToStaticMarkup(<SpeakSection {...speakProps} onDemand mode="phone" status={engineStatus("stopped")} />)
    expect(on).toContain("不起作用")
    expect(on).toContain("未载入（通话时自动载入）")
    expect(renderToStaticMarkup(<SpeakSection {...speakProps} onDemand mode="phone" status={engineStatus("starting")} />)).toContain("载入中…")
    const off = renderToStaticMarkup(<SpeakSection {...speakProps} mode="phone" status={engineStatus("stopped")} />)
    expect(off).not.toContain("不起作用")
    expect(off).toContain("未启动")
  })
})

describe("SpeakSection by call mode", () => {
  it("offers the phone outputs and injection rows on the phone", () => {
    const html = renderToStaticMarkup(<SpeakSection {...speakProps} mode="phone" />)
    expect(html).toContain("注入方式")
    expect(html).toContain("检测到通话自动开始")
    expect(html).not.toContain("Mac 虚拟麦克风")
    expect(html).not.toContain("输出到")
    expect(html).toContain("发给对方（手机）")
  })

  it("offers the virtual microphone and hides injection on the Mac", () => {
    const html = renderToStaticMarkup(<SpeakSection {...speakProps} mode="mac" />)
    expect(html).toContain("输出到")
    expect(html).not.toContain("发给对方")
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
