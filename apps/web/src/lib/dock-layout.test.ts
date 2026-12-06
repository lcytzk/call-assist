import { describe, expect, it } from "vitest"
import { ALWAYS_PANEL_IDS, PANEL_COMPONENT, PANEL_IDS, parseDockLayout } from "./dock-layout"
import { savedDockLayout } from "./preferences"

function layout(groups: string[][], overrides: Record<string, unknown> = {}) {
  return {
    grid: {
      width: 1500,
      height: 900,
      orientation: "HORIZONTAL",
      root: {
        type: "branch",
        size: 900,
        data: groups.map((views) => ({ type: "leaf", size: 500, data: { id: views[0], views, activeView: views[0] } })),
      },
    },
    panels: Object.fromEntries(PANEL_IDS.map((id) => [id, { id, contentComponent: PANEL_COMPONENT, title: id }])),
    ...overrides,
  }
}

const all = [...PANEL_IDS] as string[]

describe("parseDockLayout", () => {
  it("accepts every panel placed once, however they are grouped", () => {
    expect(parseDockLayout(layout([["conversation"], ["reply", "phrases"], ["topic", "opening", "words"]]))).toBeDefined()
    expect(parseDockLayout(layout([all]))).toBeDefined()
  })

  it("accepts a layout saved while 建议回复 was off, and rejects one whose panel table disagrees with its groups", () => {
    const without = (ids: readonly string[]) => Object.fromEntries(ids.map((id) => [id, { id, contentComponent: PANEL_COMPONENT, title: id }]))
    const quiet = [...ALWAYS_PANEL_IDS] as string[]
    expect(parseDockLayout(layout([quiet], { panels: without(ALWAYS_PANEL_IDS) }))).toBeDefined()
    expect(parseDockLayout(layout([quiet]))).toBeUndefined()
    expect(parseDockLayout(layout([all], { panels: without(ALWAYS_PANEL_IDS) }))).toBeUndefined()
  })

  it("accepts nested splits", () => {
    const nested = layout([["conversation"]])
    ;(nested.grid.root.data as unknown[]).push({
      type: "branch",
      size: 500,
      data: [
        { type: "leaf", size: 300, data: { id: "a", views: ["reply", "phrases", "topic"] } },
        { type: "leaf", size: 300, data: { id: "b", views: ["opening", "words"] } },
      ],
    })
    expect(parseDockLayout(nested)).toBeDefined()
  })

  it("rejects a layout without a panel or with an extra or duplicated one", () => {
    expect(parseDockLayout(layout([["conversation"], ["reply", "phrases", "topic", "opening"]]))).toBeUndefined()
    expect(parseDockLayout(layout([all, ["future-panel"]]))).toBeUndefined()
    expect(parseDockLayout(layout([all, ["reply"]]))).toBeUndefined()
  })

  it("rejects panel state that does not list exactly the panels", () => {
    const missing = layout([all])
    delete (missing.panels as Record<string, unknown>).words
    expect(parseDockLayout(missing)).toBeUndefined()
    const wrongComponent = layout([all])
    ;(wrongComponent.panels as Record<string, { contentComponent: string }>).reply.contentComponent = "other"
    expect(parseDockLayout(wrongComponent)).toBeUndefined()
  })

  it("rejects floating and popped-out groups", () => {
    expect(parseDockLayout(layout([all], { floatingGroups: [{ data: {}, position: {} }] }))).toBeUndefined()
    expect(parseDockLayout(layout([all], { popoutGroups: [{}] }))).toBeUndefined()
    expect(parseDockLayout(layout([all], { floatingGroups: [], popoutGroups: [] }))).toBeDefined()
  })

  it("survives garbage and the old column widths", () => {
    for (const value of [undefined, null, "x", 3, [], {}, { grid: {} }, { grid: { root: { type: "leaf" } } }, { two: [0.6, 0.4] }]) {
      expect(parseDockLayout(value)).toBeUndefined()
    }
  })
})

describe("savedDockLayout", () => {
  it("reads only a valid saved layout and ignores the old columnSizes", () => {
    const saved = layout([all])
    expect(savedDockLayout({ dockLayout: saved as never })).toEqual(saved)
    expect(savedDockLayout({ dockLayout: { grid: {} } as never })).toBeUndefined()
    expect(savedDockLayout({ columnSizes: { two: [0.5, 0.5] } } as never)).toBeUndefined()
    expect(savedDockLayout({})).toBeUndefined()
  })
})
