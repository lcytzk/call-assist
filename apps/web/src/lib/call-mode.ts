import type { SpeakOutput } from "@api/speak/types"
import type { SourceId } from "@api/types"
import type { CaptureTarget } from "@/hooks/use-capture"
import type { Preferences } from "./preferences"
import type { SpeakSettings } from "./speak-settings"

export type CallMode = "phone" | "mac"

export const MAC_APP_SOURCE: SourceId = "mac-app"

export const MAC_OUTPUT_OPTIONS: { value: SpeakSettings["macOutput"]; label: string; title: string }[] = [
  { value: "mac-virtual-mic", label: "Mac 虚拟麦克风", title: "合成的语音和你的麦克风一起送进虚拟麦克风，通话 app 的麦克风选它" },
  { value: "mac", label: "Mac 本机播放", title: "在这台 Mac 的扬声器上播放" },
]

export function savedCallMode(preferences: Preferences): CallMode {
  return preferences.callMode === "mac" ? "mac" : "phone"
}

export function speakOutputFor(mode: CallMode, settings: Pick<SpeakSettings, "output" | "macOutput">): SpeakOutput {
  return mode === "mac" ? settings.macOutput : settings.output
}

export function captureTarget(input: { mode: CallMode; phoneSerial: string | undefined; phoneSource: SourceId; macApp: string | undefined }): CaptureTarget | undefined {
  if (input.mode === "mac") return input.macApp ? { source: MAC_APP_SOURCE, serial: input.macApp } : undefined
  return input.phoneSerial ? { source: input.phoneSource, serial: input.phoneSerial } : undefined
}
