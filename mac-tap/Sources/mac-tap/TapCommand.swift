import AppKit
import CoreAudio
import Foundation
import MacTapCore

struct TapOptions {
  var bundlePrefix: String?
  var pid: Int32?
  var mute = false
  var seconds: Double?
}

func listApps() {
  let apps = audioProcesses().map { process -> [String: Any] in
    [
      "pid": process.pid,
      "bundleId": process.bundleID,
      "name": NSRunningApplication(processIdentifier: process.pid)?.localizedName ?? process.bundleID,
      "outputting": process.outputting,
    ]
  }
  printJSON(apps)
}

func matchingProcesses(_ options: TapOptions) -> [AudioProcess] {
  audioProcesses().filter { process in
    if let pid = options.pid { return process.pid == pid }
    guard let prefix = options.bundlePrefix, !process.bundleID.isEmpty else { return false }
    return process.bundleID == prefix || process.bundleID.hasPrefix(prefix + ".") || process.bundleID.hasPrefix(prefix)
  }
}

final class ProcessTap {
  private var tapID = AudioObjectID(kAudioObjectUnknown)
  private var aggregateID = AudioObjectID(kAudioObjectUnknown)
  private var procID: AudioDeviceIOProcID?
  private let writeQueue = DispatchQueue(label: "mac-tap.write")

  func start(processes: [AudioProcess], mute: Bool) throws {
    let description = CATapDescription(stereoMixdownOfProcesses: processes.map { $0.objectID })
    description.uuid = UUID()
    description.muteBehavior = mute ? .muted : .unmuted
    description.isPrivate = true
    try check(AudioHardwareCreateProcessTap(description, &tapID), "创建进程音频采集")

    var subDevices: [[String: Any]] = []
    var aggregate: [String: Any] = [
      kAudioAggregateDeviceNameKey: "call-assist-tap",
      kAudioAggregateDeviceUIDKey: UUID().uuidString,
      kAudioAggregateDeviceIsPrivateKey: true,
      kAudioAggregateDeviceIsStackedKey: false,
      kAudioAggregateDeviceTapAutoStartKey: true,
      kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: description.uuid.uuidString, kAudioSubTapDriftCompensationKey: true]],
    ]
    if let output = defaultOutputUID() {
      subDevices = [[kAudioSubDeviceUIDKey: output]]
      aggregate[kAudioAggregateDeviceMainSubDeviceKey] = output
      aggregate[kAudioAggregateDeviceSubDeviceListKey] = subDevices
    }
    try check(AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &aggregateID), "创建聚合设备")

    guard let format = readValue(tapID, kAudioTapPropertyFormat, initial: AudioStreamBasicDescription()), format.mSampleRate > 0 else {
      throw AudioFailure(description: "读不到采集的音频格式")
    }
    log("tapping rate=\(format.mSampleRate) channels=\(format.mChannelsPerFrame) interleaved=\(format.mFormatFlags & kAudioFormatFlagIsNonInterleaved == 0) muted=\(mute)")

    var resampler = LinearResampler(from: format.mSampleRate, to: 48000)
    let nonInterleaved = format.mFormatFlags & kAudioFormatFlagIsNonInterleaved != 0
    try check(AudioDeviceCreateIOProcIDWithBlock(&procID, aggregateID, DispatchQueue(label: "mac-tap.io", qos: .userInteractive)) { [writeQueue] _, input, _, _, _ in
      let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
      let mono = ProcessTap.mono(buffers, nonInterleaved: nonInterleaved)
      let data = floatToS16LE(resampler.process(mono))
      guard !data.isEmpty else { return }
      writeQueue.async { FileHandle.standardOutput.write(data) }
    }, "注册采集回调")
    try check(AudioDeviceStart(aggregateID, procID), "开始采集")
    log("streaming")
  }

  private static func mono(_ buffers: UnsafeMutableAudioBufferListPointer, nonInterleaved: Bool) -> [Float] {
    let floats = buffers.compactMap { buffer -> (UnsafeBufferPointer<Float>, Int)? in
      guard let data = buffer.mData else { return nil }
      return (UnsafeBufferPointer(start: data.assumingMemoryBound(to: Float.self), count: Int(buffer.mDataByteSize) / 4), Int(buffer.mNumberChannels))
    }
    if nonInterleaved, let frames = floats.map({ $0.0.count }).min(), !floats.isEmpty {
      return (0..<frames).map { frame in floats.reduce(0) { $0 + $1.0[frame] } / Float(floats.count) }
    }
    return floats.first.map { averageChannels(interleaved: $0.0, channels: max(1, $0.1)) } ?? []
  }

  func stop() {
    if let procID { AudioDeviceStop(aggregateID, procID); AudioDeviceDestroyIOProcID(aggregateID, procID) }
    if aggregateID != kAudioObjectUnknown { AudioHardwareDestroyAggregateDevice(aggregateID) }
    if tapID != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tapID) }
    writeQueue.sync {}
  }
}

func runTap(_ options: TapOptions) throws -> ProcessTap {
  let deadline = Date().addingTimeInterval(10)
  var processes = matchingProcesses(options)
  while processes.isEmpty && Date() < deadline {
    Thread.sleep(forTimeInterval: 0.3)
    processes = matchingProcesses(options)
  }
  guard !processes.isEmpty else { throw AudioFailure(description: "没有找到正在使用音频的目标 app（先打开它，通话时才有声音）") }
  log("processes " + processes.map { "\($0.bundleID)#\($0.pid)" }.joined(separator: ","))
  let tap = ProcessTap()
  try tap.start(processes: processes, mute: options.mute)
  return tap
}
