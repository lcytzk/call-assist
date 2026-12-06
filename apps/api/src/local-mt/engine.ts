import { join } from "node:path"
import { LocalWorker, type LocalWorkerCommand, type LocalWorkerOptions, type WorkerJob } from "../local-worker.ts"
import { historyWindow, type Pair } from "./history.ts"
import type { SpeakTranslateOptions } from "./options.ts"
import type { TranslationDirection } from "./types.ts"

export const MT_MODEL = "pfnet/plamo-3-translate-2b-MLX-4bit"
/** The model runs its own code (trust_remote_code), so the revision is pinned and never fetched at run time. */
export const MT_REVISION = "b37bcfc26711a619f4e58abafc77262a8425483c"

export interface Sentence {
  /** Whose queued sentences `cancel` drops. */
  owner: string
  conversation: string
  text: string
  context?: string
  direction?: TranslationDirection
  /** Not part of the running conversation: translated without its history and left out of it. */
  standalone?: boolean
  /** Only for Chinese into Japanese. */
  speakOptions?: SpeakTranslateOptions
}

interface Job extends WorkerJob, Sentence {}

export function localMtCommand(appRoot: string, env: NodeJS.ProcessEnv = process.env): LocalWorkerCommand {
  const dir = env.LOCAL_MT_DIR ?? join(appRoot, "data", "local-mt")
  const python = env.LOCAL_MT_PYTHON ?? join(dir, "venv", "bin", "python")
  const script = env.LOCAL_MT_SCRIPT ?? join(appRoot, "local-mt", "worker.py")
  const snapshot = join(dir, "hf", "hub", `models--${MT_MODEL.replace("/", "--")}`, "snapshots", MT_REVISION)
  const files = ["modeling_plamo_mlx.py", "tokenization_plamo.py", ...[1, 2, 3].map((part) => `model-0000${part}-of-00003.safetensors`)]
  return {
    command: python,
    args: [script, MT_MODEL, MT_REVISION],
    env: { HF_HOME: join(dir, "hf"), HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1" },
    required: env.LOCAL_MT_SCRIPT ? [] : [python, ...files.map((file) => join(snapshot, file))],
  }
}

/** Translation on this machine, in the order asked; the other party's sentences each see the ones before them, standalone ones see none. */
export class LocalMtEngine extends LocalWorker<Job> {
  private conversation = ""
  private history: Pair[] = []

  constructor(command: LocalWorkerCommand, options: LocalWorkerOptions = {}) {
    super({ name: "local-mt", label: "本地翻译", requestTimeoutMs: 30_000, gpu: "mt" }, command, options)
  }

  translate(sentence: Sentence, onDelta?: (text: string) => void): Promise<string> {
    return new Promise((resolve, reject) => this.submit({ ...sentence, onDelta, resolve, reject }))
  }

  cancel(owner: string): void {
    for (let index = this.queue.length - 1; index >= 0; index--) {
      if (this.queue[index].owner === owner) this.queue.splice(index, 1)[0].reject(new Error("对话已重新开始"))
    }
  }

  protected encode({ conversation, text, context, direction = "ja-zh", standalone, speakOptions }: Job) {
    if (standalone) {
      const { examples = [], ...options } = direction === "zh-ja" ? (speakOptions ?? {}) : {}
      return { header: { text, context, direction, standalone: true, history: examples, ...options } }
    }
    if (conversation !== this.conversation) {
      this.conversation = conversation
      this.history = []
    }
    return { header: { text, context, direction, history: historyWindow(this.history) } }
  }

  protected completed(job: Job, translation: string): void {
    if (translation && !job.standalone && job.conversation === this.conversation) this.history.push([job.text, translation])
  }
}
