import type { SerializedDockview } from "dockview-react"

export const PANEL_IDS = ["conversation", "reply", "phrases", "topic", "opening", "words"] as const
export type PanelId = (typeof PANEL_IDS)[number]

export const PANEL_TITLES: Record<PanelId, string> = {
  conversation: "对话",
  reply: "建议回复",
  phrases: "常用句",
  topic: "通话主题",
  opening: "开场白",
  words: "预习单词",
}

export const PANEL_COMPONENT = "panel"

export const PANEL_MIN_WIDTH_PX = 220
export const PANEL_MIN_HEIGHT_PX = 90

type Tree = { type?: unknown; data?: unknown }

function leafViews(node: unknown, found: string[]): boolean {
  const { type, data } = (node ?? {}) as Tree
  if (type === "branch") return Array.isArray(data) && data.every((child) => leafViews(child, found))
  if (type !== "leaf" || typeof data !== "object" || data === null) return false
  const views = (data as { views?: unknown }).views
  if (!Array.isArray(views) || !views.every((view) => typeof view === "string")) return false
  found.push(...(views as string[]))
  return true
}

function hasItems(value: unknown): boolean {
  return Array.isArray(value) ? value.length > 0 : typeof value === "object" && value !== null && Object.keys(value).length > 0
}

/** Only a layout that holds every panel exactly once, docked in the grid, is trusted; anything else means the default. */
export function parseDockLayout(value: unknown): SerializedDockview | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const layout = value as Partial<SerializedDockview>
  if (hasItems(layout.floatingGroups) || hasItems(layout.popoutGroups) || hasItems(layout.edgeGroups)) return undefined
  if (typeof layout.grid !== "object" || layout.grid === null) return undefined
  const views: string[] = []
  if (!leafViews(layout.grid.root, views)) return undefined
  const expected = [...PANEL_IDS].sort()
  const placed = [...views].sort()
  if (placed.length !== expected.length || placed.some((id, index) => id !== expected[index])) return undefined
  const panels = layout.panels
  if (typeof panels !== "object" || panels === null) return undefined
  const known = Object.keys(panels).sort()
  if (known.length !== expected.length || known.some((id, index) => id !== expected[index])) return undefined
  if (!PANEL_IDS.every((id) => panels[id]?.contentComponent === PANEL_COMPONENT)) return undefined
  return layout as SerializedDockview
}
