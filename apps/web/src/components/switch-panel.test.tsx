import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SwitchPanelBody, type SwitchPanelProps } from "./switch-panel"
import { ReplyPanel } from "./reply-panel"
import { Conversation } from "@/lib/conversation"
import { DEFAULT_SPEAK_SETTINGS } from "@/lib/speak-settings"

const noop = () => {}
const ok = { tone: "ok" as const, text: "可用" }

const baseProps: SwitchPanelProps = {
  recording: false,
  callMode: { mode: "phone", onModeChange: noop, mac: { apps: [], selected: undefined, onSelect: noop, onRefresh: noop, loading: false, error: undefined, status: ok } },
  virtualMic: {
    devices: undefined,
    error: undefined,
    status: undefined,
    micUid: undefined,
    outUid: undefined,
    active: false,
    onMicChange: noop,
    onOutChange: noop,
    onActiveChange: noop,
    onRefresh: noop,
  },
  capture: { autoGain: false, onAutoGainChange: noop, monitoring: false, onMonitoringChange: noop },
  other: { recognize: true, onRecognizeChange: noop, choice: "qwen" as never, onChoiceChange: noop, status: ok, localRecognizer: false, gate: false, onGateChange: noop },
  mine: {
    enabled: true,
    onEnabledChange: noop,
    mode: "realtime",
    onModeChange: noop,
    localRecognizer: false,
    utteranceUnsupported: false,
    utteranceUnsupportedHint: "",
    gate: false,
    onGateChange: noop,
    muteWhileOther: false,
    onMuteWhileOtherChange: noop,
    dropEcho: false,
    onDropEchoChange: noop,
  },
  translation: {
    translates: true,
    onTranslatesChange: noop,
    providerTranslates: false,
    source: "plamo",
    onSourceChange: noop,
    localStatus: ok,
    serialLocal: false,
    serialLocalAvailable: true,
    onSerialLocalChange: noop,
  },
  replies: { suggestReply: true, onSuggestReplyChange: noop, provider: "deepseek", onProviderChange: noop, providerStatus: ok, difficulty: "n5", onDifficultyChange: noop },
  speak: { enabled: true, onEnabledChange: noop, settings: DEFAULT_SPEAK_SETTINGS, onSettingsChange: noop, status: undefined, error: undefined, onStatus: noop, modelLabel: "DeepSeek" },
  experiments: { ordinaryCall: false, onOrdinaryCallChange: noop },
}

const render = (override: Partial<SwitchPanelProps>) => renderToStaticMarkup(<SwitchPanelBody {...baseProps} {...override} />)

const section = (html: string, title: string) => new RegExp(`<section aria-label="${title}".*?</section>`).exec(html)?.[0] ?? ""

const dependents: { group: string; master: string; dependents: string[]; off: Partial<SwitchPanelProps> }[] = [
  { group: "对方识别", master: "识别", dependents: ["识别服务"], off: { other: { ...baseProps.other, recognize: false } } },
  { group: "我的识别", master: "我的麦克风", dependents: ["识别方式", "对方说话时屏蔽我的麦克风", "丢弃和对方重复的句子"], off: { mine: { ...baseProps.mine, enabled: false } } },
  { group: "对方翻译", master: "翻译", dependents: ["来源", "识别和翻译排队", "本地 PLaMo：可用"], off: { translation: { ...baseProps.translation, translates: false } } },
  { group: "建议回复", master: "建议回复", dependents: ["回复模型", "回复难度"], off: { replies: { ...baseProps.replies, suggestReply: false } } },
  { group: "代我说日语", master: "启用", dependents: ["输出到", "生成语音", "试一句", "检测到通话自动开始", "引擎"], off: { speak: { ...baseProps.speak, enabled: false } } },
]

describe("SwitchPanelBody master switches", () => {
  it.each(dependents)("shows the rows under $master when it is on and only $master when off", ({ group, master, dependents, off }) => {
    const on = section(render({}), group)
    const collapsed = section(render(off), group)
    expect(collapsed).toContain(master)
    for (const label of dependents) {
      expect(on).toContain(label)
      expect(collapsed).not.toContain(label)
    }
  })

  it("keeps rows greyed, not hidden, while recording", () => {
    const html = render({ recording: true })
    expect(html).toContain("识别服务")
    expect(html).toContain("disabled")
  })
})

describe("ReplyPanel when 建议回复 is off", () => {
  const conversation = new Conversation({
    requestReply: async () => ({ roundTripMs: 0, result: { their_zh: "" } }),
    readKana: async () => undefined,
    sendEntry: noop,
    context: () => ({ topic: "", keyterms: [], suggestReply: false, translateByModel: false, providerTranslates: false, replyPauseMs: 0 }),
  })
  const panel = (suggestReply: boolean) => renderToStaticMarkup(<ReplyPanel snapshot={conversation.getSnapshot()} conversation={conversation} suggestReply={suggestReply} />)

  it("shows one line without generate button or rescue phrases", () => {
    const html = panel(false)
    expect(html).toContain("建议回复已关闭")
    expect(html).not.toContain("为最新一句生成")
    expect(html).not.toContain("すみません")
  })

  it("is unchanged when on", () => {
    const html = panel(true)
    expect(html).not.toContain("建议回复已关闭")
    expect(html).toContain("すみません")
  })
})
