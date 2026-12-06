import type { Reading } from "@api/kana/types"
import type { SpeakInput } from "@api/reply/types"
import type { TranscriptEntry } from "@api/types"
import { Conversation, type ConversationContext } from "./conversation"
import { LocalTranslator, type TranslatorSocket } from "./local-translator"
import { finalizeLocalSpeak, type ReplySettings, requestReply, requestSpeakTranslation, requestTidy } from "./reply-client"
import { speakClient } from "./speak-client"
import { SpeakFlow, type SpeakFlowSettings } from "./speak-flow"
import { DEFAULT_PLAMO_SPEAK, type PlamoSpeakSettings } from "./plamo-speak"
import { cloudProvider, type SpeakModel, translateSpeakLocal } from "./speak-model"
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
  readonly speakFlow: SpeakFlow
  private context: ConversationContext = { topic: "", keyterms: [], suggestReply: true, translateByModel: true, providerTranslates: false, replyPauseMs: DEFAULT_REPLY_PAUSE_MS }
  private reply: ReplySettings = { provider: "deepseek", deepseekModel: "", deepseekThinking: "" }
  private speakSettings: SpeakFlowSettings = { enabled: false, output: "phone", synthesize: true, synthTiming: "auto", playTiming: "manual", autoTranslate: true, backTranslate: true }
  private speakModel: SpeakModel = "deepseek"
  private micInCall = false
  private plamoSpeak: PlamoSpeakSettings = DEFAULT_PLAMO_SPEAK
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
      onChineseLine: (text) => {
        if (!this.micInCall) this.speakFlow.hear(text)
      },
      onReset: () => this.speakFlow.reset(),
    })
    this.speakFlow = new SpeakFlow({
      settings: () => this.speakSettings,
      context: () => ({ topic: this.context.topic, keyterms: this.context.keyterms, difficulty: this.context.difficulty }),
      turns: (except) => this.conversation.turnsForSpeak(except),
      translate: (input) => this.translateSpeak(input),
      readKana,
      synthesize: (text) => speakClient.synthesize(text, this.speakSettings.leadIn),
      play: (id, output) => speakClient.play(id, output),
      record: (line) => this.conversation.recordSpeakLine(line),
    })
  }

  configure(context: ConversationContext, reply: ReplySettings): void {
    this.context = context
    this.reply = reply
  }

  configureSpeak(settings: SpeakFlowSettings, model: SpeakModel, plamo: PlamoSpeakSettings): void {
    this.speakSettings = settings
    this.speakModel = model
    this.plamoSpeak = plamo
  }

  private async translateSpeak(input: SpeakInput) {
    const provider = cloudProvider(this.speakModel)
    const engine = this.speakModel
    if (provider) return { ...(await requestSpeakTranslation({ ...this.reply, provider }, input)), engine }
    const started = performance.now()
    const result = await translateSpeakLocal(this.translator.translate, finalizeLocalSpeak, input, this.plamoSpeak, this.topicTidy.getSnapshot().prep?.words)
    return { result, roundTripMs: Math.round(performance.now() - started), engine }
  }

  /** The microphone is live in the call: the user is speaking to the other party, so what it hears is not something to translate. */
  setMicInCall(live: boolean): void {
    this.micInCall = live
  }

  attachSender(send: Sender): void {
    this.send = send
  }
}
