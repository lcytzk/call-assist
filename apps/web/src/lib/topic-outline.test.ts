import { describe, expect, it } from "vitest"
import { parseTopicOutline, topicMode } from "./topic-outline"

const TIDY = ["要办的事", "- 预约明天 7 点", "我的信息", "- 我叫梁", "- 电话 090", "想问的问题", "- 要不要订金", "要求与底线", "- 不超过 3000 日元", "其他", "- 靠窗"].join("\n")

describe("parseTopicOutline", () => {
  it("orders the sections for the call: questions, my info, tasks, limits, other", () => {
    const outline = parseTopicOutline(TIDY)
    expect(outline.kind).toBe("outline")
    if (outline.kind !== "outline") return
    expect(outline.sections.map((section) => section.title)).toEqual(["想问的问题", "我的信息", "要办的事", "要求与底线", "其他"])
    expect(outline.sections[1].items).toEqual(["我叫梁", "电话 090"])
  })

  it("skips blank lines, tolerates trailing colons and other bullet marks", () => {
    const outline = parseTopicOutline("\n想问的问题：\n\n・要不要订金\n* 有没有包间\n")
    expect(outline).toEqual({ kind: "outline", sections: [{ title: "想问的问题", items: ["要不要订金", "有没有包间"] }] })
  })

  it("keeps a header the model invented, after the known ones", () => {
    const outline = parseTopicOutline("备注\n- 带小孩\n要办的事\n- 订位")
    expect(outline.kind === "outline" && outline.sections.map((section) => section.title)).toEqual(["要办的事", "备注"])
  })

  it("merges a header that appears twice", () => {
    const outline = parseTopicOutline("我的信息\n- 姓名\n要办的事\n- 订位\n我的信息\n- 电话")
    expect(outline.kind === "outline" && outline.sections[0]).toEqual({ title: "我的信息", items: ["姓名", "电话"] })
  })

  it("puts bullets with no header in an untitled section first", () => {
    const outline = parseTopicOutline("- 订位\n其他\n- 靠窗")
    expect(outline.kind === "outline" && outline.sections.map((section) => section.title)).toEqual(["", "其他"])
  })

  it("keeps a plain line under a header as an item", () => {
    const outline = parseTopicOutline("要办的事\n- 订位\n明天晚上")
    expect(outline.kind === "outline" && outline.sections[0].items).toEqual(["订位", "明天晚上"])
  })

  it("leaves free text as text", () => {
    expect(parseTopicOutline("  明天 7 点，两个人，想订位\n还要问订金 ")).toEqual({ kind: "text", text: "明天 7 点，两个人，想订位\n还要问订金" })
  })

  it("treats a header with nothing under it as free text", () => {
    expect(parseTopicOutline("想问的问题").kind).toBe("text")
  })
})

describe("topicMode", () => {
  it("edits an empty topic whatever was chosen", () => {
    expect(topicMode(false, "")).toBe("edit")
    expect(topicMode(false, "  \n")).toBe("edit")
  })

  it("reads a settled topic until editing is asked for, and reads again once it is accepted", () => {
    expect(topicMode(false, TIDY)).toBe("read")
    expect(topicMode(true, TIDY)).toBe("edit")
    expect(topicMode(false, TIDY)).toBe("read")
  })
})
