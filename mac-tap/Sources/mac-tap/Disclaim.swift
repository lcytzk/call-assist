import Foundation

@_silgen_name("responsibility_spawnattrs_setdisclaim")
private func setDisclaim(_ attr: UnsafeMutablePointer<posix_spawnattr_t?>, _ disclaim: Int32) -> Int32

private let disclaimedKey = "MAC_TAP_DISCLAIMED"

/// macOS asks for audio permission on behalf of the "responsible" process, which for a child of node would be node itself.
/// Re-running ourselves with that responsibility disclaimed makes the grant belong to this binary.
func runDisclaimed() {
  guard ProcessInfo.processInfo.environment[disclaimedKey] == nil, let path = Bundle.main.executablePath else { return }
  var attr: posix_spawnattr_t?
  posix_spawnattr_init(&attr)
  guard setDisclaim(&attr, 1) == 0 else { return }
  var environment = ProcessInfo.processInfo.environment
  environment[disclaimedKey] = "1"
  let envp = environment.map { strdup("\($0.key)=\($0.value)") } + [nil]
  let argv = CommandLine.arguments.map { strdup($0) } + [nil]
  var child: pid_t = 0
  guard posix_spawn(&child, path, nil, &attr, argv, envp) == 0 else { return }
  for number in [SIGTERM, SIGINT, SIGHUP] {
    signal(number, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: number, queue: .global())
    source.setEventHandler { kill(child, number) }
    source.resume()
  }
  var status: Int32 = 0
  waitpid(child, &status, 0)
  exit((status & 0x7f) == 0 ? (status >> 8) & 0xff : 1)
}
