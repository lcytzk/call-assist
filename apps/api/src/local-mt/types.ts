import type { LocalWorkerStatus } from "../local-worker-types.ts"

export type { LocalWorkerStatus as LocalMtStatus } from "../local-worker-types.ts"

/** Page to backend over `/api/local-mt/ws`, besides the plain texts `release` and `retry`. */
export type LocalMtRequest =
  /** `conversation` changes when the conversation starts over, and the history with it. */
  | { type: "translate"; id: string; conversation: string; text: string; context?: string }
  /** Drop what this page still has waiting. */
  | { type: "reset" }

export type LocalMtMessage =
  | { type: "status"; status: LocalWorkerStatus }
  /** The whole translation so far. */
  | { type: "delta"; id: string; text: string }
  | { type: "done"; id: string; text: string }
  | { type: "error"; id: string; message: string }
