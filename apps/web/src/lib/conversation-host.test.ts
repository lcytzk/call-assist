import type { ServerMessage } from "@api/types"
import { describe, expect, it } from "vitest"
import { ConversationHost } from "./conversation-host"

const zhLine = (id: string): ServerMessage => ({ type: "final", entry: { id, speaker: "me", source: "stt", text: "我想预约", lang: "zh", startMs: 0, endMs: 1, timing: "provider" } })

function host() {
  const made = new ConversationHost()
  made.configureSpeak({ enabled: true, output: "phone", synthesize: false, synthTiming: "manual", playTiming: "manual", autoTranslate: false, backTranslate: false }, "deepseek", { form: "polite", easy: false, useTopic: true, useGlossary: true, examples: "" })
  return made
}

describe("Chinese from the microphone", () => {
  it("becomes a 代我说 line, as before", () => {
    const made = host()
    made.conversation.handleServer(zhLine("me1"))
    expect(made.speakFlow.getSnapshot().lines).toHaveLength(1)
  })

  it("does not while the microphone is live in the call: the user is speaking to the other party", () => {
    const made = host()
    made.setMicInCall(true)
    made.conversation.handleServer(zhLine("me1"))
    expect(made.speakFlow.getSnapshot().lines).toHaveLength(0)
    made.setMicInCall(false)
    made.conversation.handleServer(zhLine("me2"))
    expect(made.speakFlow.getSnapshot().lines).toHaveLength(1)
  })
})
