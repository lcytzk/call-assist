import { readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { analyze, initAnalyzer } from "./analyzer.ts"
import { foldReading } from "./kana-utils.ts"

beforeAll(() => initAnalyzer())

describe("analyzer alone (no number reader, no dictionaries)", () => {
  it("reports its sentence accuracy on the gold set", () => {
    const rows = readFileSync(join(import.meta.dirname, "..", "..", "test", "fixtures", "kana-gold.tsv"), "utf8")
      .split("\n")
      .filter((line) => line.trim() && !line.startsWith("#"))
      .map((line) => line.split("\t"))
    let exact = 0
    for (const [sentence, gold] of rows) {
      const reading = analyze(sentence)
        .filter((morpheme) => morpheme.pos !== "記号" && morpheme.pos !== "補助記号")
        .map((morpheme) => morpheme.reading ?? morpheme.surface)
        .join("")
      if (foldReading(reading) === foldReading(gold)) exact++
    }
    console.log(`analyzer only: ${exact}/${rows.length} (${((exact / rows.length) * 100).toFixed(1)}%)`)
    expect(exact).toBeGreaterThan(0)
  })
})
