import type { LocalWorkerStatus } from "../local-worker-types.ts"
import type { SpeakTranslateOptions } from "./options.ts"

export type { LocalWorkerStatus as LocalMtStatus } from "../local-worker-types.ts"

/** ja-zh is the other party's speech; zh-ja is the user's Chinese said in Japanese. */
export type TranslationDirection = "ja-zh" | "zh-ja"

/** Page to backend over `/api/local-mt/ws`, besides the plain texts `release` and `retry`. */
export type LocalMtRequest =
  /** `conversation` changes when the conversation starts over, and the history with it. A standalone sentence sees no history and is not remembered. */
  | { type: "translate"; id: string; conversation: string; text: string; context?: string; direction?: TranslationDirection; standalone?: boolean } & SpeakTranslateOptions
  /** Drop what this page still has waiting. */
  | { type: "reset" }

export type LocalMtMessage =
  | { type: "status"; status: LocalWorkerStatus }
  /** The whole translation so far. */
  | { type: "delta"; id: string; text: string }
  | { type: "done"; id: string; text: string }
  | { type: "error"; id: string; message: string }
