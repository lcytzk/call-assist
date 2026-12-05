// Stand-in for local-asr/worker.py in tests: same protocol, no model. Text is "<priority marker>:<samples>".
const send = (message) => process.stdout.write(JSON.stringify(message) + "\n")
const delay = Number(process.env.FAKE_ASR_DELAY_MS ?? 20)
setTimeout(() => send({ event: "ready", peakGb: 1 }), Number(process.env.FAKE_ASR_LOAD_MS ?? 50))
let buffer = Buffer.alloc(0)
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const newline = buffer.indexOf(10)
    if (newline < 0) return
    const request = JSON.parse(buffer.subarray(0, newline).toString())
    if (buffer.length < newline + 1 + request.bytes) return
    const first = buffer.readInt16LE(newline + 1)
    buffer = buffer.subarray(newline + 1 + request.bytes)
    if (first === 666) process.exit(3)
    setTimeout(() => send({ id: request.id, text: `${first}:${request.bytes / 2}${request.language === "Japanese" ? "" : `@${request.language}`}` }), delay)
  }
})
process.stdin.on("end", () => process.exit(0))
