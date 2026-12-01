import type { SourceId } from "@api/types"

export interface SourceInfo {
  id: SourceId
  label: string
  hint: string
  needsPhone: boolean
}

export const SOURCES: SourceInfo[] = [
  { id: "android-call", label: "通话对方的声音", hint: "只录通话里对方说的话，手机上要正在通话。", needsPhone: true },
  { id: "android-call-both", label: "通话双方（排查用）", hint: "对方和你的声音一起录；用来排查，日常用上一项。", needsPhone: true },
  { id: "android-media", label: "手机播放的声音（手机静音）", hint: "录整机输出，录的时候手机自己不出声。", needsPhone: true },
  { id: "android-media-dup", label: "手机播放的声音（手机出声）", hint: "手机照常出声，同时录下来；需要 Android 13 以上。", needsPhone: true },
  { id: "mac-input", label: "Mac 输入设备", hint: "Mac 的麦克风，或 BlackHole 这类虚拟声卡。", needsPhone: false },
  { id: "test-tone", label: "测试音", hint: "后端合成的 440 Hz 音（响 1 秒停 1 秒），不用手机就能检查整条链路。", needsPhone: false },
]

export function sourceLabel(id: SourceId): string {
  return SOURCES.find((source) => source.id === id)?.label ?? id
}
