import { describe, expect, it } from "vitest"
import { automaticMode, modelUse, modelTranslates } from "./model-use"

const bools = [true, false]

describe("the model call for a finished line of the other side", () => {
  const rows = bools.flatMap((providerTranslates) =>
    bools.flatMap((translateByModel) => bools.flatMap((suggestReply) => bools.map((fromRecogniser) => ({ providerTranslates, translateByModel, suggestReply, fromRecogniser })))),
  )

  it.each(rows)("%j", ({ fromRecogniser, ...switches }) => {
    const translates = switches.translateByModel && !(switches.providerTranslates && fromRecogniser)
    const expected = switches.suggestReply ? "reply" : translates ? "translate" : undefined
    expect(automaticMode(switches, fromRecogniser)).toBe(expected)
    expect(modelTranslates(switches, fromRecogniser)).toBe(translates)
  })

  it("covers the cases the settings describe", () => {
    const on = { suggestReply: true, translateByModel: true, providerTranslates: false }
    expect(automaticMode(on, true)).toBe("reply")
    expect(automaticMode({ ...on, suggestReply: false }, true)).toBe("translate")
    expect(automaticMode({ ...on, suggestReply: false, providerTranslates: true }, true)).toBeUndefined()
    expect(automaticMode({ ...on, suggestReply: false, providerTranslates: true }, false)).toBe("translate")
    expect(automaticMode({ ...on, suggestReply: false, translateByModel: false }, true)).toBeUndefined()
  })
})

describe("modelUse", () => {
  it("names what the model does for the status line", () => {
    const on = { suggestReply: true, translateByModel: true, providerTranslates: false }
    expect(modelUse(on)).toBe("both")
    expect(modelUse({ ...on, providerTranslates: true })).toBe("reply")
    expect(modelUse({ ...on, translateByModel: false })).toBe("reply")
    expect(modelUse({ ...on, suggestReply: false })).toBe("translate")
    expect(modelUse({ ...on, suggestReply: false, providerTranslates: true })).toBe("none")
    expect(modelUse({ ...on, suggestReply: false, translateByModel: false })).toBe("none")
  })
})
