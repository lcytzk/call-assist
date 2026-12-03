import type { TidyOpening, TidyPrep } from "@api/reply/types"
import { beforeEach, describe, expect, it } from "vitest"
import { savedOpening, savedPrep } from "./prep"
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

describe("saved opening", () => {
  const sentence = { ja: "せんしゅう、もうしこみしょをゆうそうしました。", zh: "上周我邮寄了申请表。", reading }
  const OPENING: TidyOpening = { sentences: [sentence], note: "名字要自己补上" }

  beforeEach(() => {
    const store = new Map<string, string>()
    globalThis.localStorage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) } as Storage
  })

  it("survives a reload through the preferences, with its note and the folded state", () => {
    savePreferences({ opening: OPENING, openingCollapsed: true })
    expect(savedOpening(loadPreferences().opening)).toEqual(OPENING)
    expect(loadPreferences().openingCollapsed).toBe(true)
  })

  it("has no note key when there is none", () => {
    expect(savedOpening({ sentences: [sentence] })).toEqual({ sentences: [sentence] })
  })

  it.each([undefined, null, "x", {}, { sentences: "a" }, { sentences: [] }, { sentences: [{ ja: "はい。" }] }])("forgets what it cannot draw: %j", (value) => {
    expect(savedOpening(value)).toBeUndefined()
  })

  it("keeps the good sentences and drops the broken ones", () => {
    expect(savedOpening({ sentences: [sentence, { ja: 1 }] })).toEqual({ sentences: [sentence] })
  })
})
