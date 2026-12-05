import OpusScript from "opusscript"
import { BYTES_PER_FRAME, RATE } from "./wav-pcm.ts"

export const PACKET_MS = 20
const FRAME_SAMPLES = (RATE * PACKET_MS) / 1000
const FRAME_BYTES = FRAME_SAMPLES * BYTES_PER_FRAME
const BITRATE = 96_000

export interface PacketFramer {
  silence: Buffer
  /** 48 kHz stereo s16le to packets of PACKET_MS each, ready to write to the server's client-audio socket. */
  encode(pcm: Buffer): Buffer[]
}

/** The server reads each packet as a 4-byte big-endian length followed by one Opus packet. */
export function framePacket(opus: Buffer): Buffer {
  const header = Buffer.alloc(4)
  header.writeUInt32BE(opus.length)
  return Buffer.concat([header, opus])
}

export function createOpusFramer(): PacketFramer {
  const encoder = new OpusScript(RATE, 2, OpusScript.Application.AUDIO)
  encoder.setBitrate(BITRATE)
  const encodeFrame = (frame: Buffer) => framePacket(Buffer.from(encoder.encode(frame, FRAME_SAMPLES)))
  return {
    silence: encodeFrame(Buffer.alloc(FRAME_BYTES)),
    encode(pcm) {
      const padded = Buffer.alloc(Math.ceil(pcm.length / FRAME_BYTES) * FRAME_BYTES)
      pcm.copy(padded)
      const packets: Buffer[] = []
      for (let offset = 0; offset < padded.length; offset += FRAME_BYTES) packets.push(encodeFrame(padded.subarray(offset, offset + FRAME_BYTES)))
      return packets
    },
  }
}
