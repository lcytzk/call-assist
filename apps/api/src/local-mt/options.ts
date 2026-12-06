import type { Pair } from "./history.ts"

/** PLaMo's own chat-template parameters for Chinese into Japanese. */
export interface SpeakTranslateOptions {
  form?: "polite" | "plain"
  /** Target language ja-easy; the template does not allow a form with it. */
  easy?: boolean
  glossary?: { source: string; target: string }[]
  /** Source / translation pairs shown to the model first. */
  examples?: Pair[]
}

export const MAX_GLOSSARY = 40
export const MAX_EXAMPLES = 8
const MAX_TERM = 80
const MAX_EXAMPLE = 200

const usable = (value: unknown, limit: number): value is string => typeof value === "string" && value.trim() !== "" && value.length <= limit && !value.includes("<|plamo:")

/** Whatever the page sends is cut down to what the template accepts, so a bad entry is dropped, not an error. */
export function cleanSpeakOptions(request: { form?: unknown; easy?: unknown; glossary?: unknown; examples?: unknown }): SpeakTranslateOptions {
  const easy = request.easy === true
  const form = !easy && (request.form === "polite" || request.form === "plain") ? request.form : undefined
  const glossary = (Array.isArray(request.glossary) ? request.glossary : [])
    .filter((entry): entry is { source: string; target: string } => usable(entry?.source, MAX_TERM) && usable(entry?.target, MAX_TERM))
    .slice(0, MAX_GLOSSARY)
    .map(({ source, target }) => ({ source, target }))
  const examples = (Array.isArray(request.examples) ? request.examples : [])
    .filter((pair): pair is Pair => Array.isArray(pair) && pair.length === 2 && usable(pair[0], MAX_EXAMPLE) && usable(pair[1], MAX_EXAMPLE))
    .slice(0, MAX_EXAMPLES)
    .map(([source, translation]): Pair => [source, translation])
  return { ...(form && { form }), ...(easy && { easy }), ...(glossary.length && { glossary }), ...(examples.length && { examples }) }
}
