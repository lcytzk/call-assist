import type { TidyPrep } from "@api/reply/types"
import { beforeEach, describe, expect, it } from "vitest"
import { savedPrep } from "./prep"
import { loadPreferences, savePreferences } from "./preferences"

const reading = {
  chunks: [{ t: "予約", k: "よやく", source: "analyzer" as const }],
  kana: "よやく",
}
const PREP: TidyPrep = {
  words: [{ ja: "予約", zh: "预约", reading }],
  phrases: [{ ja: "予約をお願いします。", zh: "我想预約。", when: "说明来意", reading }],
}

describe("saved prep", () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    globalThis.localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    } as Storage
  })

  it("survives a reload through the preferences", () => {
    savePreferences({ topic: "预约", prep: PREP })
    expect(savedPrep(loadPreferences().prep)).toEqual(PREP)
  })

  it("is gone once cleared", () => {
    savePreferences({ topic: "预约", prep: undefined })
    expect(savedPrep(loadPreferences().prep)).toBeUndefined()
  })

  it.each([undefined, null, "x", 3, {}, { words: "a" }, { words: [], phrases: [] }, { words: [{ ja: "予約" }], phrases: [{ ja: "a", zh: "b", reading }] }])(
    "forgets what it cannot draw: %j",
    (value) => {
      expect(savedPrep(value)).toBeUndefined()
    },
  )

  it("keeps the entries that are fine and drops the broken ones", () => {
    expect(savedPrep({ words: [PREP.words[0], { ja: 1 }], phrases: [] })).toEqual({ words: PREP.words, phrases: [] })
  })
})
