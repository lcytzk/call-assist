// Stand-in for local-mt/worker.py in tests: same protocol, no model. The result says what it was given: "译:<text>|<history length>|<context>", plus "|zh-ja" for that direction.
const send = (message) => process.stdout.write(JSON.stringify(message) + "\n")
setTimeout(() => send({ event: "ready", peakGb: 1 }), Number(process.env.FAKE_MT_LOAD_MS ?? 50))
require("readline")
  .createInterface({ input: process.stdin })
  .on("line", (line) => {
    const { id, text, history, context, direction, form, easy, glossary } = JSON.parse(line)
    if (text === "crash") process.exit(3)
    if (text === "bad") return send({ id, error: "boom" })
    const result = `译:${text}|${history.length}${history.length ? `:${history[0][0]}` : ""}|${context ?? ""}${direction === "zh-ja" ? `|zh-ja${form ? `:${form}` : ""}${easy ? ":easy" : ""}${glossary ? `:g${glossary.length}` : ""}` : ""}`
    setTimeout(() => send({ id, delta: "译:" }), 5)
    setTimeout(() => send({ id, text: result }), Number(process.env.FAKE_MT_DELAY_MS ?? 10))
  })
  .on("close", () => process.exit(0))
