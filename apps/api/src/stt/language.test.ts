import { describe, expect, it } from "vitest"
import { utteranceCall } from "./batch/index.ts"
import { LANGUAGE_CODES, LOCAL_LANGUAGE_NAMES } from "./types.ts"

describe("recognition language", () => {
  it("has a code for Japanese and Chinese at every provider", () => {
    expect(LANGUAGE_CODES.soniox).toEqual({ ja: "ja", zh: "zh" })
    expect(LANGUAGE_CODES.elevenlabs).toEqual({ ja: "ja", zh: "zho" })
    expect(LOCAL_LANGUAGE_NAMES).toEqual({ ja: "Japanese", zh: "Chinese" })
  })

  it("asks the batch api for the channel's language, Japanese by default", async () => {
    const forms: FormData[] = []
    const fetchStub: typeof fetch = async (_url, init) => (forms.push(init!.body as FormData), new Response(JSON.stringify({ text: "你好" })))
    const secrets = { get: (name: string) => (name === "ELEVENLABS_API_KEY" ? "KEY" : undefined) }
    const wav = Buffer.alloc(64)
    const call = (language?: "zh") => utteranceCall("elevenlabs", secrets, { keyterms: [], translate: false, language })!
    const original = globalThis.fetch
    globalThis.fetch = fetchStub
    try {
      await call()(wav)
      await call("zh")(wav)
    } finally {
      globalThis.fetch = original
    }
    expect(forms.map((form) => form.get("language_code"))).toEqual(["ja", "zho"])
  })
})
