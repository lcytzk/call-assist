import CoreAudio
import Foundation
import MacTapCore

struct MixOptions {
  var micUID: String
  var outUID: String
}

/// Two devices, two clocks: each runs its own callback and meets in a queue, so neither needs an aggregate device.
final class VirtualMic {
  private let micQueue = SampleQueue(maxBacklog: 48000 / 5, keepAfterTrim: 48000 / 20)
  private let speechQueue = SampleQueue()
  private var speechResampler: LinearResampler
  private var reader = S16LEReader()
  private var micProc: AudioDeviceIOProcID?
  private var outProc: AudioDeviceIOProcID?
  private var micDevice = AudioObjectID(0)
  private var outDevice = AudioObjectID(0)
  private let outRate: Double

  init(options: MixOptions) throws {
    let devices = audioDevices()
    guard let mic = devices.first(where: { $0.uid == options.micUID && $0.inputChannels > 0 }) else { throw AudioFailure(description: "找不到输入设备 \(options.micUID)") }
    guard let out = devices.first(where: { $0.uid == options.outUID && $0.outputChannels > 0 }) else { throw AudioFailure(description: "找不到输出设备 \(options.outUID)") }
    micDevice = mic.objectID
    outDevice = out.objectID
    outRate = out.sampleRate
    speechResampler = LinearResampler(from: 48000, to: outRate)
    try startMic(rate: mic.sampleRate, channels: mic.inputChannels)
    try startOutput(channels: out.outputChannels)
  }

  func pushSpeech(_ chunk: Data) {
    speechQueue.push(speechResampler.process(reader.read(chunk)))
  }

  private func startMic(rate: Double, channels: Int) throws {
    var resampler = LinearResampler(from: rate, to: outRate)
    let queue = micQueue
    try check(AudioDeviceCreateIOProcIDWithBlock(&micProc, micDevice, DispatchQueue(label: "mac-tap.mic", qos: .userInteractive)) { _, input, _, _, _ in
      let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
      guard let first = buffers.first, let data = first.mData else { return }
      let samples = UnsafeBufferPointer(start: data.assumingMemoryBound(to: Float.self), count: Int(first.mDataByteSize) / 4)
      queue.push(resampler.process(averageChannels(interleaved: samples, channels: max(1, Int(first.mNumberChannels)))))
    }, "注册麦克风回调")
    try check(AudioDeviceStart(micDevice, micProc), "开始读麦克风")
  }

  private func startOutput(channels: Int) throws {
    let mic = micQueue
    let speech = speechQueue
    try check(AudioDeviceCreateIOProcIDWithBlock(&outProc, outDevice, DispatchQueue(label: "mac-tap.out", qos: .userInteractive)) { _, _, _, output, _ in
      let buffers = UnsafeMutableAudioBufferListPointer(output)
      guard let first = buffers.first else { return }
      let perFrame = max(1, Int(first.mNumberChannels))
      let frames = Int(first.mDataByteSize) / 4 / perFrame
      let mixed = mix(mic.pop(frames), speech.pop(frames))
      for buffer in buffers {
        guard let data = buffer.mData else { continue }
        let channelsInBuffer = max(1, Int(buffer.mNumberChannels))
        let out = data.assumingMemoryBound(to: Float.self)
        for frame in 0..<min(frames, Int(buffer.mDataByteSize) / 4 / channelsInBuffer) {
          for channel in 0..<channelsInBuffer { out[frame * channelsInBuffer + channel] = mixed[frame] }
        }
      }
    }, "注册输出回调")
    try check(AudioDeviceStart(outDevice, outProc), "开始写虚拟麦克风")
  }

  func stop() {
    if let micProc { AudioDeviceStop(micDevice, micProc); AudioDeviceDestroyIOProcID(micDevice, micProc) }
    if let outProc { AudioDeviceStop(outDevice, outProc); AudioDeviceDestroyIOProcID(outDevice, outProc) }
  }
}
