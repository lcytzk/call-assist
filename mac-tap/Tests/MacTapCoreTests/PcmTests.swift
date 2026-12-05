import Foundation
import Testing
@testable import MacTapCore

@Test func resamplerKeepsLengthRatioAcrossChunks() {
  var resampler = LinearResampler(from: 44100, to: 48000)
  let input = [Float](repeating: 0.5, count: 4410)
  var total = 0
  for _ in 0..<10 { total += resampler.process(input).count }
  #expect(abs(total - 48000) <= 2)
}

@Test func resamplerKeepsConstantSignalConstant() {
  var resampler = LinearResampler(from: 48000, to: 44100)
  let output = resampler.process([Float](repeating: 0.25, count: 480)) + resampler.process([Float](repeating: 0.25, count: 480))
  #expect(output.dropFirst().allSatisfy { abs($0 - 0.25) < 1e-5 })
}

@Test func s16RoundTripAndOddByteCarry() {
  var reader = S16LEReader()
  let data = floatToS16LE([0.5, -0.5, 1.0, -1.0])
  let first = reader.read(data.prefix(3))
  let second = reader.read(data.dropFirst(3))
  let all = first + second
  #expect(all.count == 4)
  #expect(abs(all[0] - 0.5) < 1e-3 && abs(all[1] + 0.5) < 1e-3 && all[2] > 0.999 && all[3] <= -0.999)
}

@Test func floatToS16Clips() {
  let data = floatToS16LE([2, -2])
  #expect([UInt8](data) == [0xFF, 0x7F, 0x01, 0x80])
}

@Test func averageChannelsDownmixesInterleaved() {
  let stereo: [Float] = [1, 0, 0.5, 0.5]
  let mono = stereo.withUnsafeBufferPointer { averageChannels(interleaved: $0, channels: 2) }
  #expect(mono == [0.5, 0.5])
}

@Test func mixSumsAndClips() {
  #expect(mix([0.4, 0.9], [0.4]) == [0.8, 0.9])
  #expect(mix([0.9], [0.9]) == [1])
}

@Test func queuePadsWithSilenceAndTrimsBacklog() {
  let queue = SampleQueue(maxBacklog: 10, keepAfterTrim: 4)
  queue.push([1, 2])
  #expect(queue.pop(3) == [1, 2, 0])
  queue.push((1...11).map(Float.init))
  #expect(queue.count == 4)
  #expect(queue.pop(4) == [8, 9, 10, 11])
}
