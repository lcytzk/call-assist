import Foundation

public struct LinearResampler {
  private let step: Double
  private var position = 0.0
  private var last: Float = 0

  public init(from: Double, to: Double) {
    step = from / to
  }

  public mutating func process(_ input: [Float]) -> [Float] {
    guard !input.isEmpty else { return [] }
    if step == 1 { return input }
    var output: [Float] = []
    output.reserveCapacity(Int(Double(input.count) / step) + 2)
    while true {
      let index = Int(position.rounded(.down))
      if index + 1 >= input.count { break }
      let fraction = Float(position - Double(index))
      let a = index < 0 ? last : input[index]
      output.append(a * (1 - fraction) + input[index + 1] * fraction)
      position += step
    }
    position -= Double(input.count)
    last = input[input.count - 1]
    return output
  }
}

public func floatToS16LE(_ samples: [Float]) -> Data {
  var data = Data(capacity: samples.count * 2)
  for sample in samples {
    let value = Int16((max(-1, min(1, sample)) * 32767).rounded())
    data.append(UInt8(truncatingIfNeeded: value))
    data.append(UInt8(truncatingIfNeeded: value >> 8))
  }
  return data
}

/// Pipe reads split samples anywhere, so an odd trailing byte waits for the next chunk.
public struct S16LEReader {
  private var carry: UInt8?

  public init() {}

  public mutating func read(_ chunk: Data) -> [Float] {
    var bytes = [UInt8](chunk)
    if let held = carry {
      bytes.insert(held, at: 0)
      carry = nil
    }
    if bytes.count % 2 == 1 { carry = bytes.removeLast() }
    return stride(from: 0, to: bytes.count, by: 2).map { index in
      Float(Int16(bitPattern: UInt16(bytes[index]) | UInt16(bytes[index + 1]) << 8)) / 32768
    }
  }
}

public func averageChannels(interleaved samples: UnsafeBufferPointer<Float>, channels: Int) -> [Float] {
  guard channels > 1 else { return Array(samples) }
  let frames = samples.count / channels
  return (0..<frames).map { frame in
    var sum: Float = 0
    for channel in 0..<channels { sum += samples[frame * channels + channel] }
    return sum / Float(channels)
  }
}

public func mix(_ a: [Float], _ b: [Float]) -> [Float] {
  (0..<max(a.count, b.count)).map { index in
    let sum = (index < a.count ? a[index] : 0) + (index < b.count ? b[index] : 0)
    return max(-1, min(1, sum))
  }
}

/// Mic and speech come from different clocks, so reads pad with silence and a backlog is cut to stay near-live.
public final class SampleQueue {
  private var samples: [Float] = []
  private let lock = NSLock()
  private let maxBacklog: Int
  private let keepAfterTrim: Int

  public init(maxBacklog: Int = .max, keepAfterTrim: Int = 0) {
    self.maxBacklog = maxBacklog
    self.keepAfterTrim = keepAfterTrim
  }

  public var count: Int {
    lock.lock()
    defer { lock.unlock() }
    return samples.count
  }

  public func push(_ incoming: [Float]) {
    lock.lock()
    defer { lock.unlock() }
    samples.append(contentsOf: incoming)
    if samples.count > maxBacklog { samples.removeFirst(samples.count - keepAfterTrim) }
  }

  public func pop(_ count: Int) -> [Float] {
    lock.lock()
    defer { lock.unlock() }
    let taken = Array(samples.prefix(count))
    samples.removeFirst(taken.count)
    return taken + [Float](repeating: 0, count: count - taken.count)
  }
}
