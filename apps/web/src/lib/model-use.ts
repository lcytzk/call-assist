import type { ReplyMode } from "@api/reply/types"

export interface ModelSwitches {
  suggestReply: boolean
  translateByModel: boolean
  /** The recogniser delivers the Chinese itself. */
  providerTranslates: boolean
}

export type ModelUse = "none" | "translate" | "reply" | "both"

/** Typed lines never come with Chinese from a recogniser. */
export function modelTranslates({ translateByModel, providerTranslates }: ModelSwitches, fromRecogniser: boolean): boolean {
  return translateByModel && !(providerTranslates && fromRecogniser)
}

/** The one model call a finished line of the other side gets on its own, if any. */
export function automaticMode(switches: ModelSwitches, fromRecogniser: boolean): ReplyMode | undefined {
  if (switches.suggestReply) return "reply"
  return modelTranslates(switches, fromRecogniser) ? "translate" : undefined
}

export function modelUse(switches: ModelSwitches): ModelUse {
  const translates = modelTranslates(switches, true)
  if (switches.suggestReply) return translates ? "both" : "reply"
  return translates ? "translate" : "none"
}

export const MODEL_USE_LABEL: Record<Exclude<ModelUse, "none">, string> = {
  translate: "仅翻译",
  reply: "仅回复",
  both: "翻译+回复",
}
