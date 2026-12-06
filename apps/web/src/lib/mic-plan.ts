export interface MicPlanInput {
  /** The Mac microphone is meant to be in the phone call. */
  micToCall: boolean
  linkStreaming: boolean
  recording: boolean
  /** The user's own line is recognised (我的麦克风). */
  recognition: boolean
  running: boolean
}

/** The microphone runs while it feeds the call and the link is up, or while a recording recognises it; nothing else keeps it open. */
export function micPlan({ micToCall, linkStreaming, recording, recognition, running }: MicPlanInput): "start" | "stop" | "keep" {
  if (micToCall && linkStreaming) return "start"
  if (running && !(recording && recognition)) return "stop"
  return "keep"
}

/** What to tell the backend about the microphone mode now, if anything: the first message waits for the link, and a switch-off is sent once. */
export function micModeMessage(input: { on: boolean; muted: boolean; sentOn: boolean; linkStreaming: boolean }): { on: boolean; muted: boolean } | undefined {
  if (!input.linkStreaming || (!input.on && !input.sentOn)) return undefined
  return { on: input.on, muted: input.muted }
}
