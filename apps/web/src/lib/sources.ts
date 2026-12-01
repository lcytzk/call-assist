import type { SourceId } from "@api/types"

/** What the app listens to: the phone's own playback, which includes VoIP calls such as Rakuten Link. */
export const PHONE_SOUND: SourceId = "android-media-dup"
export const ORDINARY_CALL: SourceId = "android-call"

export function sourceLabel(id: SourceId): string {
  if (id === ORDINARY_CALL) return "普通电话"
  return id === PHONE_SOUND ? "手机声音" : "测试音"
}
