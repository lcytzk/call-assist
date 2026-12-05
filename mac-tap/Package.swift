// swift-tools-version:5.9
import PackageDescription
import Foundation

let plist = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Info.plist").path

let package = Package(
  name: "mac-tap",
  platforms: [.macOS("14.4")],
  targets: [
    .target(name: "MacTapCore"),
    .executableTarget(
      name: "mac-tap",
      dependencies: ["MacTapCore"],
      linkerSettings: [.unsafeFlags(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", plist])]
    ),
    .testTarget(name: "MacTapCoreTests", dependencies: ["MacTapCore"]),
  ]
)
