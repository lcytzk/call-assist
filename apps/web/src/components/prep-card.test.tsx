import type { TidyPrep } from "@api/reply/types"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { OpeningCard } from "./opening-card"
import { PhrasesCard, WordsCard } from "./prep-card"
import { DockedContext } from "@/hooks/use-docked"

const noop = () => {}
const reading = { chunks: [], kana: "" }
const phrase = { ja: "予約をお願いします。", zh: "我想预约。", when: "说明来意", reading }
const word = { ja: "予約", zh: "预约", reading }
const docked = (node: React.ReactNode) => renderToStaticMarkup(<DockedContext value>{node}</DockedContext>)

describe("a clear button for each item", () => {
  it("is on the phrases, the opening and the words, in the docked and the plain layout", () => {
    const prep: TidyPrep = { words: [word], phrases: [phrase] }
    const opening = { sentences: [{ ja: "もしもし。", zh: "喂。", reading }] }
    for (const render of [docked, renderToStaticMarkup]) {
      expect(render(<PhrasesCard phrases={prep.phrases} onClear={noop} />)).toContain("清除")
      expect(render(<WordsCard prep={prep} recording={false} onClear={noop} />)).toContain("清除")
      expect(render(<OpeningCard opening={opening} collapsed={false} onClear={noop} onCollapsedChange={noop} recording={false} conversationEpoch={0} />)).toContain("清除")
    }
  })

  it("is not shown for an item that is empty, and the words list does not clear phrases", () => {
    expect(renderToStaticMarkup(<PhrasesCard phrases={[]} onClear={noop} />)).not.toContain("清除")
    expect(renderToStaticMarkup(<WordsCard prep={{ words: [], phrases: [phrase] }} recording={false} onClear={noop} />)).not.toContain("清除")
    expect(renderToStaticMarkup(<OpeningCard opening={undefined} collapsed={false} onClear={noop} onCollapsedChange={noop} recording={false} conversationEpoch={0} />)).not.toContain("清除")
    expect(renderToStaticMarkup(<WordsCard prep={undefined} recording={false} onClear={noop} />)).not.toContain("清除预习")
  })
})
