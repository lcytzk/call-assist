import { describe, expect, it } from "vitest"
import { transcribeElevenLabs } from "./elevenlabs.ts"
import { errorDetail } from "./http.ts"
import { supportsUtterance, utteranceCall } from "./index.ts"
import { transcribeQwen } from "./qwen.ts"
import { transcribeSoniox } from "./soniox.ts"
import { BatchError, type UtteranceOptions } from "./types.ts"

const WAV = Buffer.from("RIFFfakewav")
interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
}

function fakeFetch(respond: (call: Call, index: number) => { status?: number; json?: unknown; text?: string }) {
  const calls: Call[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const call: Call = { url: String(input), method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body }
    calls.push(call)
    const { status = 200, json, text } = respond(call, calls.length - 1)
    return new Response(text ?? (json === undefined ? "" : JSON.stringify(json)), { status })
  }
  return { calls, fetch: fetchImpl }
}

async function failureOf(attempt: Promise<unknown>): Promise<BatchError> {
  try {
    await attempt
  } catch (error) {
    return error as BatchError
  }
  throw new Error("expected the call to fail")
}

const base = (fetchImpl: typeof fetch, extra: Partial<UtteranceOptions> = {}): UtteranceOptions => ({ apiKey: "KEY", language: "ja", fetch: fetchImpl, sleep: async () => {}, ...extra })

describe("ElevenLabs batch", () => {
  it("posts the wav as multipart to the speech-to-text endpoint with the key, model, Japanese and the key terms", async () => {
    const { calls, fetch } = fakeFetch(() => ({ json: { text: " 予約をお願いします ", language_code: "jpn", words: [] } }))
    const result = await transcribeElevenLabs(WAV, base(fetch, { keyterms: ["予約金", "個室"] }))
    expect(result).toEqual({ text: "予約をお願いします" })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ url: "https://api.elevenlabs.io/v1/speech-to-text", method: "POST" })
    expect(calls[0].headers["xi-api-key"]).toBe("KEY")
    const form = calls[0].body as FormData
    expect(form.get("model_id")).toBe("scribe_v2")
    expect(form.get("language_code")).toBe("ja")
    expect(form.get("tag_audio_events")).toBe("false")
    expect(form.getAll("keyterms")).toEqual(["予約金", "個室"])
    const file = form.get("file") as File
    expect(file.name).toBe("utterance.wav")
    expect(file.type).toBe("audio/wav")
    expect(Buffer.from(await file.arrayBuffer())).toEqual(WAV)
  })

  it("maps a rejected key to a fatal error and a rate limit to a retryable one, with the service's own message", async () => {
    const rejected = fakeFetch(() => ({ status: 401, json: { detail: { status: "invalid_api_key", message: "Invalid API key" } } }))
    const error = await failureOf(transcribeElevenLabs(WAV, base(rejected.fetch)))
    expect(error).toBeInstanceOf(BatchError)
    expect(error).toMatchObject({ fatal: true, status: 401 })
    expect(error.message).toContain("Invalid API key")

    const limited = fakeFetch(() => ({ status: 429, text: "slow down" }))
    expect(await failureOf(transcribeElevenLabs(WAV, base(limited.fetch)))).toMatchObject({ fatal: false, status: 429 })
  })

  it("reports a network failure as a plain error", async () => {
    const failing: typeof fetch = async () => {
      throw new TypeError("fetch failed")
    }
    const error = await failureOf(transcribeElevenLabs(WAV, base(failing)))
    expect(error).toMatchObject({ fatal: false })
    expect(error.message).toContain("fetch failed")
  })
})

describe("Qwen batch", () => {
  const answer = { choices: [{ message: { role: "assistant", content: " こんにちは " } }], usage: { seconds: 1 } }

  it("posts a chat completion with the audio as a base64 data URL, Japanese in asr_options and the topic as the system message", async () => {
    const { calls, fetch } = fakeFetch(() => ({ json: answer }))
    const result = await transcribeQwen(WAV, base(fetch, { topic: "预约餐厅", keyterms: ["予約金"] }))
    expect(result).toEqual({ text: "こんにちは" })
    expect(calls[0].url).toBe("https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions")
    expect(calls[0].headers).toMatchObject({ Authorization: "Bearer KEY", "Content-Type": "application/json" })
    const body = JSON.parse(calls[0].body as string)
    expect(body).toMatchObject({ model: "qwen3-asr-flash", stream: false, asr_options: { language: "ja", enable_itn: false } })
    expect(body.messages[0]).toEqual({ role: "system", content: "预约餐厅\n予約金" })
    expect(body.messages[1].content[0]).toEqual({ type: "input_audio", input_audio: { data: `data:audio/wav;base64,${WAV.toString("base64")}` } })
  })

  it("uses the mainland site when that is where the key was found to belong", async () => {
    const { calls, fetch } = fakeFetch(() => ({ json: answer }))
    await transcribeQwen(WAV, base(fetch, { region: "cn" }))
    expect(calls[0].url).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions")
  })

  it("with no region known, tries the mainland site once when the international one refuses the key, and remembers it", async () => {
    const remembered: string[] = []
    const { calls, fetch } = fakeFetch((call) => (call.url.includes("dashscope-intl") ? { status: 401, json: { error: { message: "Incorrect API key" } } } : { json: answer }))
    const result = await transcribeQwen(WAV, base(fetch, { rememberRegion: (region) => void remembered.push(region) }))
    expect(result.text).toBe("こんにちは")
    expect(calls.map((call) => call.url.split("/")[2])).toEqual(["dashscope-intl.aliyuncs.com", "dashscope.aliyuncs.com"])
    expect(remembered).toEqual(["cn"])
  })

  it("does not try the other site when the region is already known", async () => {
    const { calls, fetch } = fakeFetch(() => ({ status: 401, json: { error: { message: "Incorrect API key" } } }))
    const error = await failureOf(transcribeQwen(WAV, base(fetch, { region: "intl" })))
    expect(error).toMatchObject({ fatal: true, status: 401 })
    expect(calls).toHaveLength(1)
  })

  it("sends the audio again without the context when the service refuses the system message", async () => {
    const { calls, fetch } = fakeFetch((_call, index) => (index === 0 ? { status: 400, json: { error: { message: "bad system message" } } } : { json: answer }))
    const result = await transcribeQwen(WAV, base(fetch, { region: "intl", topic: "预约" }))
    expect(result.text).toBe("こんにちは")
    expect(calls).toHaveLength(2)
    expect(JSON.parse(calls[1].body as string).messages).toHaveLength(1)
  })

  it("takes a workspace domain from the url option", async () => {
    const { calls, fetch } = fakeFetch(() => ({ json: answer }))
    await transcribeQwen(WAV, base(fetch, { url: "https://ws1.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/" }))
    expect(calls[0].url).toBe("https://ws1.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/chat/completions")
  })

  it("returns empty text for an empty answer", async () => {
    const { fetch } = fakeFetch(() => ({ json: { choices: [{ message: { content: "" } }] } }))
    expect(await transcribeQwen(WAV, base(fetch, { region: "intl" }))).toEqual({ text: "" })
  })
})

describe("Soniox batch", () => {
  function sonioxServer(options: { statuses?: string[]; tokens?: unknown[]; failAt?: string } = {}) {
    const statuses = [...(options.statuses ?? ["processing", "completed"])]
    return fakeFetch((call) => {
      const path = call.url.replace("https://api.soniox.com/v1", "")
      if (path === "/files" && call.method === "POST") return { status: 201, json: { id: "file-1" } }
      if (path === "/transcriptions" && call.method === "POST") return { status: 201, json: { id: "tr-1", status: "queued" } }
      if (path === "/transcriptions/tr-1" && call.method === "GET") return { json: { id: "tr-1", status: statuses.shift() ?? "completed", error_message: null } }
      if (path === "/transcriptions/tr-1/transcript") return { json: { id: "tr-1", tokens: options.tokens ?? [{ text: "予約", start_ms: 0 }, { text: "です", start_ms: 300 }] } }
      if (call.method === "DELETE") return { status: 204 }
      return { status: 404, text: path }
    })
  }

  it("uploads, creates the transcription with the async model, polls, reads the transcript and deletes both", async () => {
    const { calls, fetch } = sonioxServer()
    const result = await transcribeSoniox(WAV, base(fetch, { topic: "预约", keyterms: ["予約金"] }))
    expect(result).toEqual({ text: "予約です" })
    expect(calls.map((call) => `${call.method} ${call.url.replace("https://api.soniox.com/v1", "")}`)).toEqual([
      "POST /files",
      "POST /transcriptions",
      "GET /transcriptions/tr-1",
      "GET /transcriptions/tr-1",
      "GET /transcriptions/tr-1/transcript",
      "DELETE /transcriptions/tr-1",
      "DELETE /files/file-1",
    ])
    expect(calls.every((call) => call.headers.Authorization === "Bearer KEY")).toBe(true)
    const file = (calls[0].body as FormData).get("file") as File
    expect(file.name).toBe("utterance.wav")
    expect(JSON.parse(calls[1].body as string)).toEqual({
      model: "stt-async-v6",
      file_id: "file-1",
      language_hints: ["ja"],
      context: { text: "预约", terms: ["予約金"] },
    })
  })

  it("asks for the Chinese when told to and splits the translation tokens from the spoken ones", async () => {
    const { calls, fetch } = sonioxServer({
      tokens: [
        { text: "予約", translation_status: "original" },
        { text: "です", translation_status: "original" },
        { text: "预约", translation_status: "translation" },
        { text: "。", translation_status: "translation" },
      ],
    })
    const result = await transcribeSoniox(WAV, base(fetch, { translate: true }))
    expect(result).toEqual({ text: "予約です", translation: "预约。" })
    expect(JSON.parse(calls[1].body as string).translation).toEqual({ type: "one_way", target_language: "zh" })
  })

  it("reports the service's message when the transcription fails, and still deletes what it uploaded", async () => {
    const { calls, fetch } = sonioxServer({ statuses: ["error"] })
    const error = await failureOf(transcribeSoniox(WAV, base(fetch)))
    expect(error.message).toContain("识别失败")
    expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(2)
  })

  it("gives up when the transcription never completes", async () => {
    const { fetch } = sonioxServer({ statuses: Array(500).fill("processing") })
    const error = await failureOf(transcribeSoniox(WAV, base(fetch)))
    expect(error.message).toContain("超时")
  })

  it("maps a 401 on upload to a fatal error and a 402 to an account problem", async () => {
    const unauthorized = fakeFetch(() => ({ status: 401, json: { error_message: "bad key" } }))
    expect(await failureOf(transcribeSoniox(WAV, base(unauthorized.fetch)))).toMatchObject({ fatal: true, status: 401 })
    const broke = fakeFetch(() => ({ status: 402, json: {} }))
    const error = await failureOf(transcribeSoniox(WAV, base(broke.fetch)))
    expect(error).toMatchObject({ fatal: true, status: 402 })
    expect(error.message).toContain("余额")
  })
})

describe("registry", () => {
  it("has a batch client for every provider and none without a key", () => {
    for (const id of ["elevenlabs", "qwen", "qwen-livetranslate", "soniox"] as const) {
      expect(supportsUtterance(id)).toBe(true)
      expect(utteranceCall(id, { get: () => undefined }, { keyterms: [], translate: false })).toBeUndefined()
      expect(utteranceCall(id, { get: () => "K" }, { keyterms: [], translate: false })).toBeTypeOf("function")
    }
  })
})

describe("errorDetail", () => {
  it("reads the message from each service's error shape", () => {
    expect(errorDetail(JSON.stringify({ detail: { message: "a" } }))).toBe("a")
    expect(errorDetail(JSON.stringify({ detail: [{ msg: "b" }] }))).toBe("b")
    expect(errorDetail(JSON.stringify({ error: { message: "c" } }))).toBe("c")
    expect(errorDetail(JSON.stringify({ error_message: "d" }))).toBe("d")
    expect(errorDetail("plain")).toBe("plain")
  })
})
