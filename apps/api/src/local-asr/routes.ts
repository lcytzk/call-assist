import { localWorkerPages } from "../local-worker-pages.ts"
import type { LocalAsrEngine } from "./engine.ts"

export const localAsrPages = (engine: LocalAsrEngine) => localWorkerPages(engine, { status: (status) => status })
