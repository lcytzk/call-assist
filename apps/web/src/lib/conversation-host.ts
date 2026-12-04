import type { Reading } from "@api/kana/types"
import type { TranscriptEntry } from "@api/types"
import { Conversation, type ConversationContext } from "./conversation"
import { LocalTranslator, type TranslatorSocket } from "./local-translator"
import { type ReplySettings, requestReply, requestTidy } from "./reply-client"
import { DEFAULT_REPLY_PAUSE_MS } from "./preferences"
import { TopicTidy, type TidyInitial } from "./topic-tidy"

async function readKana(text: string): Promise<Reading | undefined> {
  try {
    const response = await fetch("/api/kana", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ texts: [text] }) })
    return ((await response.json()) as { readings: (Reading | null)[] }).readings[0] ?? undefined
  } catch {
    return undefined
  }
}

const clientId = Math.random().toString(36).slice(2)

function localMtSocket() {
  return new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/local-mt/ws?client=${clientId}`) as unknown as TranslatorSocket
}

type Sender = (patch: Partial<TranscriptEntry> & { id: string }) => void

/** The conversation with the page's current settings behind it; settings and the sender are handed in as they change. */
export class ConversationHost {
  readonly conversation: Conversation
  readonly topicTidy: TopicTidy
  readonly translator = new LocalTranslator(localMtSocket)
  private context: ConversationContext = { topic: "", keyterms: [], suggestReply: true, translateByModel: true, providerTranslates: false, replyPauseMs: DEFAULT_REPLY_PAUSE_MS }
  private reply: ReplySettings = { provider: "deepseek", deepseekModel: "", deepseekThinking: "" }
  private send: Sender = () => {}

  constructor(initialTidy?: TidyInitial) {
    this.topicTidy = new TopicTidy((topic, signal) => requestTidy(this.reply, topic, this.context.difficulty, signal), initialTidy)
    this.conversation = new Conversation({
      requestReply: (input, mode) => requestReply(this.reply, input, mode),
      readKana,
      sendEntry: (patch) => this.send(patch),
      context: () => this.context,
      translateLocal: this.translator.translate,
      resetLocal: this.translator.reset,
    })
  }

  configure(context: ConversationContext, reply: ReplySettings): void {
    this.context = context
    this.reply = reply
  }

  attachSender(send: Sender): void {
    this.send = send
  }
}
