import type { PrepWord } from "@api/reply/types"

/** How the local PLaMo translates the user's Chinese; each field is one of the model's own chat-template parameters. */
export interface PlamoSpeakSettings {
  /** `default` leaves the form to the model. */
  form: "default" | "polite" | "plain"
  /** Easy Japanese; the model allows no form with it. */
  easy: boolean
  useTopic: boolean
  useGlossary: boolean
  /** One `中文 = 日语` per line. */
  examples: string
}

export const DEFAULT_PLAMO_SPEAK: PlamoSpeakSettings = { form: "polite", easy: false, useTopic: true, useGlossary: true, examples: "" }

export const MAX_GLOSSARY = 40
export const MAX_EXAMPLES = 8
export const EXAMPLES_PLACEHOLDER = "每行一对：中文 = 日语\n例如：我想预约 = 予約をお願いします。"

export function savedPlamoSpeak(saved: Partial<PlamoSpeakSettings> | undefined): PlamoSpeakSettings {
  const value = saved ?? {}
  const flag = (key: "easy" | "useTopic" | "useGlossary") => (typeof value[key] === "boolean" ? value[key] : DEFAULT_PLAMO_SPEAK[key])
  return {
    form: value.form === "default" || value.form === "polite" || value.form === "plain" ? value.form : DEFAULT_PLAMO_SPEAK.form,
    easy: flag("easy"),
    useTopic: flag("useTopic"),
    useGlossary: flag("useGlossary"),
    examples: typeof value.examples === "string" ? value.examples : "",
  }
}

export interface GlossaryEntry {
  source: string
  target: string
}

/** Each Chinese meaning of a prepared word becomes its own entry pointing at the Japanese. */
export function glossaryFromWords(words: readonly Pick<PrepWord, "ja" | "zh">[] | undefined): GlossaryEntry[] {
  const entries = new Map<string, GlossaryEntry>()
  for (const { ja, zh } of words ?? []) {
    const target = ja.trim()
    if (!target) continue
    for (const part of zh.split(/[、，,/；;]/)) {
      const source = part.trim()
      if (source && !entries.has(`${source}\n${target}`)) entries.set(`${source}\n${target}`, { source, target })
    }
  }
  return [...entries.values()].slice(0, MAX_GLOSSARY)
}

/** `中文 = 日语` lines; a line without both sides is ignored. */
export function parseExamples(text: string): [string, string][] {
  const pairs: [string, string][] = []
  for (const line of text.split("\n")) {
    const at = line.indexOf("=")
    if (at < 0) continue
    const zh = line.slice(0, at).trim()
    const ja = line.slice(at + 1).trim()
    if (zh && ja) pairs.push([zh, ja])
  }
  return pairs.slice(0, MAX_EXAMPLES)
}

export interface PlamoSpeakRequest {
  form?: "polite" | "plain"
  easy?: boolean
  glossary?: GlossaryEntry[]
  examples?: [string, string][]
}

/** What goes with a Chinese-to-Japanese request; ja-easy takes no form. */
export function plamoSpeakRequest(settings: PlamoSpeakSettings, words: readonly Pick<PrepWord, "ja" | "zh">[] | undefined): PlamoSpeakRequest {
  const glossary = settings.useGlossary ? glossaryFromWords(words) : []
  const examples = parseExamples(settings.examples)
  return {
    ...(settings.easy ? { easy: true } : settings.form !== "default" && { form: settings.form }),
    ...(glossary.length && { glossary }),
    ...(examples.length && { examples }),
  }
}
