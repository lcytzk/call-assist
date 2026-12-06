import { join } from "node:path"
import { LocalWorker, type LocalWorkerCommand, type LocalWorkerOptions, type WorkerJob } from "../local-worker.ts"
import { historyWindow, type Pair } from "./history.ts"

export const MT_MODEL = "pfnet/plamo-3-translate-2b-MLX-4bit"
/** The model runs its own code (trust_remote_code), so the revision is pinned and never fetched at run time. */
export const MT_REVISION = "b37bcfc26711a619f4e58abafc77262a8425483c"

export interface Sentence {
  /** Whose queued sentences `cancel` drops. */
  owner: string
  conversation: string
  text: string
  context?: string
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

/** Japanese to Chinese on this machine, in the order asked, each sentence seeing the ones before it. */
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

  protected encode({ conversation, text, context }: Job) {
    if (conversation !== this.conversation) {
      this.conversation = conversation
      this.history = []
    }
    return { header: { text, context, history: historyWindow(this.history) } }
  }

  protected completed(job: Job, translation: string): void {
    if (translation && job.conversation === this.conversation) this.history.push([job.text, translation])
  }
}
