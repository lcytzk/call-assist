import { localWorkerPages } from "../local-worker-pages.ts"
import { cleanSpeakOptions } from "./options.ts"
import type { LocalMtEngine } from "./engine.ts"
import type { LocalMtMessage, LocalMtRequest } from "./types.ts"

const MAX_TEXT = 2000
const MAX_CONTEXT = 4000

export const localMtPages = (engine: LocalMtEngine) =>
  localWorkerPages(engine, {
    status: (status) => ({ type: "status", status }) satisfies LocalMtMessage,
    message: (data, holder, send) => {
      let request: LocalMtRequest
      try {
        request = JSON.parse(data) as LocalMtRequest
      } catch {
        return
      }
      if (request?.type === "reset") return engine.cancel(holder)
      if (request?.type !== "translate" || typeof request.id !== "string" || typeof request.text !== "string") return
      const { id } = request
      const reply = (message: LocalMtMessage) => {
        try {
          send(message)
        } catch {
          /* the page left while its sentence was being translated */
        }
      }
      const context = typeof request.context === "string" ? request.context.trim().slice(0, MAX_CONTEXT) : undefined
      const sentence = { owner: holder, conversation: `${holder}/${request.conversation}`, text: request.text.slice(0, MAX_TEXT), context: context || undefined, direction: request.direction === "zh-ja" ? ("zh-ja" as const) : ("ja-zh" as const), standalone: request.standalone === true, speakOptions: request.direction === "zh-ja" ? cleanSpeakOptions(request) : undefined }
      engine
        .translate(sentence, (text) => reply({ type: "delta", id, text }))
        .then((text) => reply(text ? { type: "done", id, text } : { type: "error", id, message: "本地翻译没有给出译文" }))
        .catch((error: Error) => reply({ type: "error", id, message: error.message }))
    },
  })
