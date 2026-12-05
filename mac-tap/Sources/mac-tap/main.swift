import CoreAudio
import Foundation

func argument(_ name: String, in args: [String]) -> String? {
  args.firstIndex(of: name).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
}

func fail(_ message: String) -> Never {
  log("error: \(message)")
  exit(1)
}

func onStdinClosed(_ handler: @escaping (Data) -> Void, closed: @escaping () -> Void) {
  FileHandle.standardInput.readabilityHandler = { handle in
    let data = handle.availableData
    if data.isEmpty { closed() } else { handler(data) }
  }
}

func terminateOnSignals(_ cleanup: @escaping () -> Void) -> [DispatchSourceSignal] {
  [SIGTERM, SIGINT, SIGHUP].map { number in
    signal(number, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
    source.setEventHandler { cleanup(); exit(0) }
    source.resume()
    return source
  }
}

let args = Array(CommandLine.arguments.dropFirst())
switch args.first {
case "list-apps":
  listApps()
case "list-devices":
  printJSON(audioDevices().map { ["uid": $0.uid, "name": $0.name, "inputs": $0.inputChannels, "outputs": $0.outputChannels, "sampleRate": $0.sampleRate] })
case "tap":
  runDisclaimed()
  let options = TapOptions(bundlePrefix: argument("--bundle", in: args), pid: argument("--pid", in: args).flatMap { Int32($0) }, mute: args.contains("--mute"), seconds: argument("--seconds", in: args).flatMap { Double($0) })
  guard options.bundlePrefix != nil || options.pid != nil else { fail("用法: mac-tap tap --bundle <bundle id 前缀> | --pid <pid> [--mute] [--seconds N]") }
  var tap: ProcessTap?
  let cleanup: () -> Void = { tap?.stop() }
  onStdinClosed({ _ in }, closed: { cleanup(); exit(0) })
  do { tap = try runTap(options) } catch { fail("\(error)") }
  let signals = terminateOnSignals(cleanup)
  if let seconds = options.seconds { DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { cleanup(); exit(0) } }
  withExtendedLifetime(signals) { dispatchMain() }
case "mix":
  runDisclaimed()
  guard let mic = argument("--mic", in: args), let out = argument("--out", in: args) else { fail("用法: mac-tap mix --mic <设备 uid> --out <设备 uid>") }
  let virtualMic: VirtualMic
  do { virtualMic = try VirtualMic(options: MixOptions(micUID: mic, outUID: out)) } catch { fail("\(error)") }
  log("mixing")
  let signals = terminateOnSignals { virtualMic.stop() }
  onStdinClosed({ virtualMic.pushSpeech($0) }, closed: { virtualMic.stop(); exit(0) })
  withExtendedLifetime(signals) { dispatchMain() }
default:
  fail("命令: list-apps | list-devices | tap | mix")
}
