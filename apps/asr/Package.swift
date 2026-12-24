// swift-tools-version:6.0
// The Mac's speech helpers for LifeOS, on the Neural Engine via FluidAudio: lifeos-asr hears (Parakeet, dictation),
// lifeos-tts reads aloud (Kokoro). Two programs, so one failing or stopping leaves the other alone.
import PackageDescription

let package = Package(
  name: "lifeos-asr",
  platforms: [.macOS(.v14)],
  dependencies: [.package(url: "https://github.com/FluidInference/FluidAudio.git", from: "0.7.0")],
  targets: [
    .executableTarget(name: "lifeos-asr", dependencies: [.product(name: "FluidAudio", package: "FluidAudio")]),
    .executableTarget(name: "lifeos-tts", dependencies: [.product(name: "FluidAudio", package: "FluidAudio")]),
  ]
)
