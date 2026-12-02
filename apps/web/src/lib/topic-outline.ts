export const QUESTIONS_TITLE = "想问的问题"

/** The order they matter during a call: what is left to ask, then what to answer, then the rest. */
const SECTION_ORDER = [QUESTIONS_TITLE, "我的信息", "要办的事", "要求与底线", "其他"]

export interface OutlineSection {
  title: string
  items: string[]
}

export type TopicOutline = { kind: "outline"; sections: OutlineSection[] } | { kind: "text"; text: string }

const BULLET = /^(?:[-*•・]\s*)(.*)$/

function bulletText(line: string): string | undefined {
  const match = BULLET.exec(line)
  return match ? match[1].trim() : undefined
}

function headerName(line: string): string {
  return line.replace(/[:：]\s*$/, "").trim()
}

function rank(title: string): number {
  if (title === "") return -1
  const known = SECTION_ORDER.indexOf(title)
  return known >= 0 ? known : SECTION_ORDER.length
}

/** Reads the tidied topic (header lines with "- " bullets under them); anything without that shape stays free text. */
export function parseTopicOutline(topic: string): TopicOutline {
  const lines = topic.split("\n").map((line) => line.trim()).filter(Boolean)
  const parsed = lines.map((line, index) => ({ line, bullet: bulletText(line), next: lines[index + 1] }))
  const structured = parsed.some(({ line, bullet, next }) => bullet !== undefined || SECTION_ORDER.includes(headerName(line)) || (next !== undefined && bulletText(next) !== undefined))
  if (!structured) return { kind: "text", text: topic.trim() }

  const sections: OutlineSection[] = []
  const open = (title: string): OutlineSection => {
    const existing = sections.find((section) => section.title === title)
    if (existing) return existing
    const created = { title, items: [] }
    sections.push(created)
    return created
  }

  let current = open("")
  for (const { line, bullet, next } of parsed) {
    if (bullet !== undefined) {
      if (bullet) current.items.push(bullet)
    } else if (SECTION_ORDER.includes(headerName(line)) || (next !== undefined && bulletText(next) !== undefined)) {
      current = open(headerName(line))
    } else {
      current.items.push(line)
    }
  }

  const ordered = sections
    .filter((section) => section.items.length > 0)
    .map((section, position) => ({ section, position }))
    .sort((a, b) => rank(a.section.title) - rank(b.section.title) || a.position - b.position)
    .map(({ section }) => section)
  return ordered.length ? { kind: "outline", sections: ordered } : { kind: "text", text: topic.trim() }
}

export function questionItems(outline: TopicOutline): string[] {
  return outline.kind === "outline" ? outline.sections.filter((section) => section.title === QUESTIONS_TITLE).flatMap((section) => section.items) : []
}

export type TopicMode = "read" | "edit"

/** An empty topic has nothing to read, so it is always being edited. */
export function topicMode(editing: boolean, topic: string): TopicMode {
  return editing || !topic.trim() ? "edit" : "read"
}
