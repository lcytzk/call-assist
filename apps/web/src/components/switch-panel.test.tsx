import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/use-desktop", () => ({ useWide: () => true, useDesktop: () => true }))
import { SwitchPanelBody, type SwitchPanelProps } from "./switch-panel"
import { CallLayout } from "./call-layout"
import { ConversationPanel } from "./conversation-panel"
import { ReplyPanel } from "./reply-panel"
import { Conversation } from "@/lib/conversation"
import { DEFAULT_SPEAK_SETTINGS } from "@/lib/speak-settings"

const noop = () => {}
const ok = { tone: "ok" as const, text: "可用" }

const baseProps: SwitchPanelProps = {
  recording: false,
  memory: { loaded: false, items: [], onLoadedChange: noop },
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
  capture: { autoGain: false, onAutoGainChange: noop, monitoring: false, onMonitoringChange: noop, detailedWaveform: false, onDetailedWaveformChange: noop },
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
  speak: { enabled: true, onEnabledChange: noop, settings: DEFAULT_SPEAK_SETTINGS, onSettingsChange: noop, status: undefined, error: undefined, onStatus: noop, model: "deepseek" as const, onModelChange: noop, modelStatus: { tone: "ok" as const, text: "可用" }, glossaryCount: 0 },
  experiments: { ordinaryCall: false, onOrdinaryCallChange: noop },
}

const render = (override: Partial<SwitchPanelProps>) => renderToStaticMarkup(<SwitchPanelBody {...baseProps} {...override} />)

const section = (html: string, title: string) => new RegExp(`<section aria-label="${title}".*?</section>`).exec(html)?.[0] ?? ""

const dependents: { group: string; master: string; dependents: string[]; off: Partial<SwitchPanelProps> }[] = [
  { group: "对方识别", master: "识别", dependents: ["识别服务"], off: { other: { ...baseProps.other, recognize: false } } },
  { group: "我的识别", master: "我的麦克风", dependents: ["识别方式", "对方说话时屏蔽我的麦克风", "丢弃和对方重复的句子"], off: { mine: { ...baseProps.mine, enabled: false } } },
  { group: "对方翻译", master: "翻译", dependents: ["来源", "识别和翻译排队", "本地 PLaMo：可用"], off: { translation: { ...baseProps.translation, translates: false } } },
  { group: "建议回复", master: "建议回复", dependents: ["回复模型", "回复难度"], off: { replies: { ...baseProps.replies, suggestReply: false } } },
  { group: "代我说日语", master: "启用", dependents: ["生成语音", "试一句", "检测到通话自动开始", "开头留白"], off: { speak: { ...baseProps.speak, enabled: false } } },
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

const conversation = new Conversation({
  requestReply: async () => ({ roundTripMs: 0, result: { their_zh: "" } }),
  readKana: async () => undefined,
  sendEntry: noop,
  context: () => ({ topic: "", keyterms: [], suggestReply: true, translateByModel: false, providerTranslates: false, replyPauseMs: 0 }),
})

describe("ReplyPanel", () => {
  it("shows the rescue phrases", () => {
    expect(renderToStaticMarkup(<ReplyPanel snapshot={conversation.getSnapshot()} conversation={conversation} />)).toContain("すみません")
  })
})

const layoutProps = {
  desktop: true,
  pinned: true,
  header: null,
  pinnedBar: null,
  alerts: null,
  switches: null,
  conversation: <p>对话区</p>,
  opening: null,
  phrases: <p>常用句区</p>,
  topic: null,
  words: null,
  dockLayout: undefined,
  onDockLayoutChange: noop,
  dockResetCount: 0,
}

describe("CallLayout follows 建议回复", () => {
  it("has no reply region when its panel is not given", () => {
    const html = renderToStaticMarkup(<CallLayout {...layoutProps} reply={undefined} />)
    expect(html).not.toContain("建议回复")
    expect(html).toContain("常用句区")
  })

  it("has the reply region when it is given", () => {
    expect(renderToStaticMarkup(<CallLayout {...layoutProps} reply={<section aria-label="建议回复" />} />)).toContain("建议回复")
  })
})

describe("ConversationPanel typed box", () => {
  const panel = (typedInput?: { mode: "reply" | "speak"; onSpeak: () => void }) =>
    renderToStaticMarkup(
      <ConversationPanel
        snapshot={conversation.getSnapshot()}
        conversation={conversation}
        manualInput={false}
        recording={false}
        mic={{ enabled: false, state: "idle", level: 0 } as never}
        drafts={{ other: "", mine: "", onOtherChange: noop, onMineChange: noop }}
        typedInput={typedInput}
      />,
    )

  it("generates replies when only 建议回复 is on, with no mode toggle", () => {
    const html = panel({ mode: "reply", onSpeak: noop })
    expect(html).toContain('aria-label="我想说"')
    expect(html).not.toContain("radiogroup")
  })

  it("says it in Japanese when only 代我说日语 is on, with no mode toggle", () => {
    const html = panel({ mode: "speak", onSpeak: noop })
    expect(html).toContain('aria-label="代我说"')
    expect(html).not.toContain("生成回复")
    expect(html).not.toContain("radiogroup")
  })

  it("has no typed box when neither is on", () => {
    const html = panel(undefined)
    expect(html).not.toContain('aria-label="我想说"')
    expect(html).not.toContain('aria-label="代我说"')
  })
})

describe("代我说日语 translation model", () => {
  it("is chosen in its own group, apart from the reply model, and only when enabled", () => {
    const on = section(render({}), "代我说日语")
    expect(on).toContain("翻译模型")
    expect(on).toContain("本地 PLaMo")
    expect(section(render({ speak: { ...baseProps.speak, enabled: false } }), "代我说日语")).not.toContain("翻译模型")
  })

  it("shows the PLaMo-only rows only when PLaMo is chosen", () => {
    const rows = ["语体", "简单日语", "通话主题作背景", "预习单词作术语表", "示范例句"]
    const plamo = section(render({ speak: { ...baseProps.speak, model: "plamo", glossaryCount: 12 } }), "代我说日语")
    for (const row of rows) expect(plamo).toContain(row)
    expect(plamo).toContain("12 条")
    const cloud = section(render({}), "代我说日语")
    for (const row of rows) expect(cloud).not.toContain(row)
  })

  it("greys the 语体 row while 简单日语 is on", () => {
    const html = section(render({ speak: { ...baseProps.speak, model: "plamo", settings: { ...DEFAULT_SPEAK_SETTINGS, plamo: { ...DEFAULT_SPEAK_SETTINGS.plamo, easy: true } } } }), "代我说日语")
    expect(/<div[^>]*aria-label="语体"[^>]*opacity-50|aria-label="语体"[^>]*class="[^"]*opacity-50/.test(html)).toBe(true)
  })

  it("shows the local engine's state under the row when PLaMo is chosen", () => {
    const html = section(render({ speak: { ...baseProps.speak, model: "plamo" } }), "代我说日语")
    expect(html).toContain("本地 PLaMo：可用")
  })
})

describe("内存 group", () => {
  it("puts the manual load button at the top of the panel, before 通话方式", () => {
    const html = renderToStaticMarkup(<SwitchPanelBody {...baseProps} />)
    expect(html).toContain("载入本地模型")
    expect(html).toContain("当前设置没有用到本地模型")
    expect(html.indexOf("内存")).toBeGreaterThan(-1)
    expect(html.indexOf("内存")).toBeLessThan(html.indexOf("通话方式"))
  })

  it("lists what will be loaded and offers unload once loaded", () => {
    const memory = { loaded: true, onLoadedChange: noop, items: [{ key: "asr", label: "本地识别", status: ok, detail: "载入 4.8 秒" }] }
    const html = renderToStaticMarkup(<SwitchPanelBody {...baseProps} memory={memory} />)
    expect(html).toContain("卸载本地模型")
    expect(html).toContain("本地识别")
    expect(html).toContain("载入 4.8 秒")
    expect(html).toContain("空闲时也占内存")
  })

  it("will not unload while recording", () => {
    const memory = { loaded: true, onLoadedChange: noop, items: [{ key: "asr", label: "本地识别", status: ok }] }
    const html = renderToStaticMarkup(<SwitchPanelBody {...baseProps} memory={memory} recording />)
    expect(html).toContain("录音中不能卸载")
    expect(html).toMatch(/卸载本地模型.*disabled|disabled.*卸载本地模型/s)
  })

  it("says what is unloaded while idle", () => {
    const memory = { loaded: false, onLoadedChange: noop, items: [{ key: "asr", label: "本地识别", status: { tone: "idle" as const, text: "未载入" } }] }
    const html = renderToStaticMarkup(<SwitchPanelBody {...baseProps} memory={memory} />)
    expect(html).toContain("未载入")
    expect(html).toContain("开始录音前先载入")
    expect(html).toContain("载入本地模型")
  })
})
