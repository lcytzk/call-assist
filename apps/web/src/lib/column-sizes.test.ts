import { describe, expect, it } from "vitest"
import { dragBoundary, fitMins, fractionsTemplate, parseColumnSizes, toFractions } from "./column-sizes"
import { savedColumnSizes } from "./preferences"

describe("parseColumnSizes", () => {
  it("keeps valid fractions for each layout", () => {
    expect(parseColumnSizes({ two: [0.6, 0.4], three: [0.4, 0.3, 0.3] })).toEqual({ two: [0.6, 0.4], three: [0.4, 0.3, 0.3] })
  })

  it("drops wrong length, non-numbers, tiny or not-summing-to-one values", () => {
    expect(parseColumnSizes({ two: [0.6, 0.3, 0.1], three: [0.4, 0.3] })).toEqual({})
    expect(parseColumnSizes({ two: ["0.5", "0.5"], three: [0.01, 0.5, 0.49] })).toEqual({})
    expect(parseColumnSizes({ two: [0.9, 0.9], three: [NaN, 0.5, 0.5] })).toEqual({})
  })

  it("survives garbage", () => {
    expect(parseColumnSizes(undefined)).toEqual({})
    expect(parseColumnSizes("x")).toEqual({})
    expect(parseColumnSizes(null)).toEqual({})
  })

  it("is read from the saved preferences", () => {
    expect(savedColumnSizes({ columnSizes: { two: [0.5, 0.5] } })).toEqual({ two: [0.5, 0.5] })
    expect(savedColumnSizes({})).toEqual({})
  })
})

describe("dragBoundary", () => {
  const mins = [320, 288, 288]

  it("moves width between the two neighbours only", () => {
    expect(dragBoundary([500, 400, 300], 0, 50, mins)).toEqual([550, 350, 300])
    expect(dragBoundary([500, 400, 300], 1, -40, mins)).toEqual([500, 360, 340])
  })

  it("stops at the minimum of either neighbour", () => {
    expect(dragBoundary([500, 400, 300], 0, -1000, mins)).toEqual([320, 580, 300])
    expect(dragBoundary([500, 400, 300], 0, 1000, mins)).toEqual([612, 288, 300])
    expect(dragBoundary([500, 400, 300], 1, 1000, mins)).toEqual([500, 412, 288])
  })

  it("keeps the total", () => {
    const next = dragBoundary([500, 400, 300], 0, 123, mins)
    expect(next.reduce((a, b) => a + b, 0)).toBe(1200)
  })

  it("leaves widths alone when the pair cannot satisfy both minimums", () => {
    expect(dragBoundary([310, 200, 300], 0, 20, mins)).toEqual([310, 200, 300])
  })
})

describe("fitMins", () => {
  it("keeps minimums that fit and scales those that do not", () => {
    expect(fitMins([320, 288], 1000)).toEqual([320, 288])
    expect(fitMins([300, 300], 300)).toEqual([150, 150])
  })
})

describe("template", () => {
  it("turns fractions into minmax tracks around the handle columns", () => {
    expect(fractionsTemplate([0.5, 0.3, 0.2], [20, 18, 18])).toBe("minmax(20rem,50.000fr) 0.5rem minmax(18rem,30.000fr) 0.5rem minmax(18rem,20.000fr)")
  })

  it("normalises widths to fractions", () => {
    expect(toFractions([300, 100])).toEqual([0.75, 0.25])
  })
})
