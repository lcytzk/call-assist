import CoreAudio
import Foundation

struct AudioFailure: Error, CustomStringConvertible {
  let description: String
}

func check(_ status: OSStatus, _ what: String) throws {
  if status != noErr { throw AudioFailure(description: "\(what)失败（OSStatus \(status)）") }
}

func address(_ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

func readValue<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal, as type: T.Type = T.self, initial: T) -> T? {
  var addr = address(selector, scope: scope)
  var value = initial
  var size = UInt32(MemoryLayout<T>.size)
  return AudioObjectGetPropertyData(object, &addr, 0, nil, &size, &value) == noErr ? value : nil
}

func readString(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> String? {
  var addr = address(selector, scope: scope)
  var value: Unmanaged<CFString>?
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  guard AudioObjectGetPropertyData(object, &addr, 0, nil, &size, &value) == noErr, let value else { return nil }
  return value.takeRetainedValue() as String
}

func readObjects(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> [AudioObjectID] {
  var addr = address(selector, scope: scope)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(object, &addr, 0, nil, &size) == noErr, size > 0 else { return [] }
  var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(object, &addr, 0, nil, &size, &ids) == noErr else { return [] }
  return ids
}

func channelCount(_ device: AudioObjectID, scope: AudioObjectPropertyScope) -> Int {
  var addr = address(kAudioDevicePropertyStreamConfiguration, scope: scope)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(device, &addr, 0, nil, &size) == noErr, size > 0 else { return 0 }
  let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
  defer { raw.deallocate() }
  guard AudioObjectGetPropertyData(device, &addr, 0, nil, &size, raw) == noErr else { return 0 }
  let list = UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self))
  return list.reduce(0) { $0 + Int($1.mNumberChannels) }
}

struct AudioProcess {
  let objectID: AudioObjectID
  let pid: Int32
  let bundleID: String
  let outputting: Bool
}

func audioProcesses() -> [AudioProcess] {
  readObjects(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyProcessObjectList).map { object in
    AudioProcess(
      objectID: object,
      pid: readValue(object, kAudioProcessPropertyPID, initial: Int32(0)) ?? 0,
      bundleID: readString(object, kAudioProcessPropertyBundleID) ?? "",
      outputting: (readValue(object, kAudioProcessPropertyIsRunningOutput, initial: UInt32(0)) ?? 0) != 0
    )
  }
}

struct AudioDevice {
  let objectID: AudioObjectID
  let uid: String
  let name: String
  let inputChannels: Int
  let outputChannels: Int
  let sampleRate: Double
}

func audioDevices() -> [AudioDevice] {
  readObjects(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDevices).compactMap { device in
    guard let uid = readString(device, kAudioDevicePropertyDeviceUID) else { return nil }
    return AudioDevice(
      objectID: device,
      uid: uid,
      name: readString(device, kAudioObjectPropertyName) ?? uid,
      inputChannels: channelCount(device, scope: kAudioObjectPropertyScopeInput),
      outputChannels: channelCount(device, scope: kAudioObjectPropertyScopeOutput),
      sampleRate: readValue(device, kAudioDevicePropertyNominalSampleRate, initial: Float64(0)) ?? 0
    )
  }
}

func defaultOutputUID() -> String? {
  guard let device = readValue(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultOutputDevice, initial: AudioObjectID(0)) else { return nil }
  return readString(device, kAudioDevicePropertyDeviceUID)
}

func printJSON(_ value: Any) {
  let data = try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
  FileHandle.standardOutput.write(data + Data("\n".utf8))
}

func log(_ line: String) {
  FileHandle.standardError.write(Data((line + "\n").utf8))
}
