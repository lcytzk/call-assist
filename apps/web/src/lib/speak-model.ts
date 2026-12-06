import type { SpeakInput, SpeakTranslation } from "@api/reply/types"
import type { Preferences } from "./preferences"
import type { LocalSentence } from "./conversation"
import { type PlamoSpeakSettings, plamoSpeakRequest } from "./plamo-speak"
import type { ReplyProvider } from "./reply-client"

/** Which model turns the user's Chinese into Japanese; chosen apart from the one that suggests replies. */
export type SpeakModel = "deepseek" | "claude" | "plamo"

export const SPEAK_MODELS: { id: SpeakModel; label: string; title: string }[] = [
  { id: "deepseek", label: "DeepSeek", title: "需要 API key，翻得快" },
  { id: "claude", label: "Claude", title: "走 OS 里的 Claude 订阅，不需要 key" },
  { id: "plamo", label: "本地 PLaMo", title: "这台 Mac 上翻译，不联网，不分 N5 / N4" },
]

/** The short name shown on a line, so the one that made it stays visible. */
export function engineName(model: SpeakModel): string {
  return model === "plamo" ? "PLaMo" : model === "claude" ? "Claude" : "DeepSeek"
}

export function speakModelLabel(model: SpeakModel): string {
  return SPEAK_MODELS.find((entry) => entry.id === model)?.label ?? model
}

/** First load after the model became its own choice: it starts as the reply model, so nothing changes. */
export function savedSpeakModel(preferences: Preferences): SpeakModel {
  const saved = preferences.speakModel
  if (saved === "deepseek" || saved === "claude" || saved === "plamo") return saved
  return preferences.replyProvider === "claude-os" ? "claude" : "deepseek"
}

export function cloudProvider(model: SpeakModel): ReplyProvider | undefined {
  return model === "claude" ? "claude-os" : model === "deepseek" ? "deepseek" : undefined
}

type Translate = (sentence: LocalSentence, onText: (text: string) => void) => Promise<string>
type Finalize = (raw: { ja: string; back_zh: string }, backTranslate: boolean) => Promise<SpeakTranslation>

const SPEAK_CONVERSATION = 0

/** Chinese to Japanese on the local translator, with the model's own parameters (form, easy Japanese, the topic as context, a glossary from the prepared words, examples); the Japanese is read back into Chinese by a second call only when asked, and neither call touches the other party's conversation history. */
export async function translateSpeakLocal(translate: Translate, finalize: Finalize, input: SpeakInput, settings: PlamoSpeakSettings, words?: Parameters<typeof plamoSpeakRequest>[1]): Promise<SpeakTranslation> {
  const ignore = () => {}
  const context = settings.useTopic ? input.topic?.trim() || undefined : undefined
  const ja = await translate({ conversation: SPEAK_CONVERSATION, text: input.text.trim(), context, direction: "zh-ja", standalone: true, speak: plamoSpeakRequest(settings, words) }, ignore)
  const backTranslate = input.backTranslate !== false
  const back = backTranslate ? await translate({ conversation: SPEAK_CONVERSATION, text: ja, direction: "ja-zh", standalone: true }, ignore) : ""
  return finalize({ ja, back_zh: back }, backTranslate)
}
