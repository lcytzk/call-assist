export interface ReplyModes {
  suggestReply: boolean
  speakForMe: boolean
}

export type TypedMode = "reply" | "speak"

/** 建议回复 and 代我说日语 both answer the user's own line, so only one can be on; 代我说日语 wins when stored preferences have both. */
export function savedReplyModes(preferences: { suggestReply?: boolean; speakForMe?: boolean }): ReplyModes {
  const speakForMe = preferences.speakForMe === true
  return { speakForMe, suggestReply: !speakForMe && (preferences.suggestReply ?? true) }
}

export function withSuggestReply(on: boolean): ReplyModes {
  return { suggestReply: on, speakForMe: false }
}

export function withSpeakForMe(modes: ReplyModes, on: boolean): ReplyModes {
  return { speakForMe: on, suggestReply: on ? false : modes.suggestReply }
}

/** What the typed box under the conversation does; none when neither feature is on. */
export function typedMode({ suggestReply, speakForMe }: ReplyModes): TypedMode | undefined {
  return speakForMe ? "speak" : suggestReply ? "reply" : undefined
}
