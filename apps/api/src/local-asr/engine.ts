import { join } from "node:path"
import { LOCAL_LANGUAGE_NAMES, type Language } from "../stt/types.ts"
import { LocalWorker, type LocalWorkerCommand, type LocalWorkerOptions, type WorkerJob } from "../local-worker.ts"

export type { LocalAsrStatus } from "./types.ts"

export const LOCAL_PROVIDER = "qwen-local"
export const LOCAL_MODEL = "mlx-community/Qwen3-ASR-1.7B-8bit"
export const LOCAL_REVISION = "a8379a2e2f9e313c9292cdf1af4055ab56d50d55"

export type LocalAsrCommand = LocalWorkerCommand
export type Priority = "other" | "me"

interface Job extends WorkerJob {
  pcm: Int16Array
  priority: Priority
  language: Language
}

export function localAsrCommand(appRoot: string, env: NodeJS.ProcessEnv = process.env): LocalAsrCommand {
  const dir = env.LOCAL_ASR_DIR ?? join(appRoot, "data", "local-asr")
  const python = env.LOCAL_ASR_PYTHON ?? join(dir, "venv", "bin", "python")
  const script = env.LOCAL_ASR_SCRIPT ?? join(appRoot, "local-asr", "worker.py")
  const snapshot = join(dir, "hf", "hub", `models--${LOCAL_MODEL.replace("/", "--")}`, "snapshots", LOCAL_REVISION)
  return {
    command: python,
    args: [script, LOCAL_MODEL, LOCAL_REVISION],
    env: { HF_HOME: join(dir, "hf"), HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1" },
    required: env.LOCAL_ASR_SCRIPT ? [] : [python, join(snapshot, "model.safetensors")],
  }
}

export class LocalAsrEngine extends LocalWorker<Job> {
  constructor(command: LocalAsrCommand, options: LocalWorkerOptions = {}) {
    super({ name: "local-asr", label: "本地识别", requestTimeoutMs: 60_000, gpu: "asr" }, command, options)
  }

  /** The other party's audio goes before the user's own. */
  transcribe(pcm: Int16Array, priority: Priority, language: Language = "ja"): Promise<string> {
    return new Promise((resolve, reject) => {
      const behind = priority === "other" ? this.queue.findIndex((queued) => queued.priority === "me") : -1
      this.submit({ pcm, priority, language, resolve, reject }, behind >= 0 ? behind : undefined)
    })
  }

  protected encode({ pcm, language }: Job) {
    const body = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    return { header: { bytes: body.length, language: LOCAL_LANGUAGE_NAMES[language] }, body }
  }
}
