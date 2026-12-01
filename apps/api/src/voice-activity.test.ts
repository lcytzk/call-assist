import { describe, expect, it } from "vitest"
import { findSpeechSpan, planTrim, VoiceActivityDetector } from "./voice-activity.ts"

const FRAME = 0.02
const noise = (seconds: number, db = -93) => Array.from({ length: Math.round(seconds / FRAME) }, (_, i) => db + (i % 3) * 0.4)
const speech = (seconds: number, db = -30) => Array.from({ length: Math.round(seconds / FRAME) }, (_, i) => db - (i % 7 === 0 ? 20 : 0))

describe("VoiceActivityDetector", () => {
  it("confirms speech only after 300 ms of sustained activity", () => {
    const detector = new VoiceActivityDetector(FRAME)
    for (const db of noise(1)) detector.push(db)
    const states = speech(0.5).map((db) => detector.push(db).speaking)
    expect(states.indexOf(true)).toBeGreaterThanOrEqual(13)
    expect(states.indexOf(true)).toBeLessThanOrEqual(16)
  })

  it("keeps speaking through a short dip and drops after the hangover", () => {
    const detector = new VoiceActivityDetector(FRAME)
    for (const db of [...noise(1), ...speech(1)]) detector.push(db)
    expect(noise(0.2).map((db) => detector.push(db).speaking).every(Boolean)).toBe(true)
    for (const db of noise(0.5)) detector.push(db)
    expect(detector.speaking).toBe(false)
  })

  it("stops treating steady background noise as speech once the floor catches up", () => {
    const detector = new VoiceActivityDetector(FRAME)
    for (const db of noise(1)) detector.push(db)
    for (const db of noise(5, -70)) detector.push(db)
    expect(detector.speaking).toBe(true)
    for (const db of noise(7, -70)) detector.push(db)
    expect(detector.speaking).toBe(false)
  })
})

describe("findSpeechSpan and planTrim", () => {
  const call = [...noise(5), ...speech(3), ...noise(2), ...speech(3), ...noise(5)]

  it("finds the first and last speech, keeping the pause between them inside", () => {
    const span = findSpeechSpan(call, FRAME)!
    expect(span.firstFrame * FRAME).toBeGreaterThan(4.9)
    expect(span.firstFrame * FRAME).toBeLessThan(5.1)
    expect(span.lastFrame * FRAME).toBeGreaterThan(12.9)
    expect(span.lastFrame * FRAME).toBeLessThan(13.1)
  })

  it("cuts the noise-only head and tail but keeps 0.5 s padding", () => {
    const plan = planTrim(call, FRAME)
    expect(plan.speech).toBe(true)
    expect(plan.startFrame * FRAME).toBeCloseTo(4.5, 0)
    expect(plan.endFrame * FRAME).toBeCloseTo(13.5, 0)
    expect((plan.endFrame - plan.startFrame) * FRAME).toBeGreaterThan(8.5)
  })

  it("ignores a blip shorter than the onset time", () => {
    const withBlip = [...noise(3), ...speech(0.1), ...noise(3), ...speech(2), ...noise(3)]
    expect(findSpeechSpan(withBlip, FRAME)!.firstFrame * FRAME).toBeGreaterThan(5.9)
  })

  it("keeps all of it when speech runs edge to edge", () => {
    const plan = planTrim(speech(4), FRAME)
    expect(plan.startFrame).toBe(0)
    expect(plan.endFrame).toBe(200)
  })

  it("marks a recording without speech and keeps only a short sample", () => {
    const plan = planTrim([...noise(10), ...Array(50).fill(-120)], FRAME)
    expect(plan.speech).toBe(false)
    expect(plan.startFrame).toBe(0)
    expect(plan.endFrame).toBe(50)
  })
})
