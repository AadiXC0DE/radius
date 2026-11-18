// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "RadiusPaneKit",
  platforms: [.macOS(.v13)],
  products: [
    .library(name: "RadiusPaneKit", targets: ["RadiusPaneKit"]),
    .executable(name: "RadiusPaneLab", targets: ["RadiusPaneLab"]),
  ],
  targets: [
    .target(name: "RadiusPaneKit"),
    .executableTarget(name: "RadiusPaneLab", dependencies: ["RadiusPaneKit"]),
    .testTarget(name: "RadiusPaneKitTests", dependencies: ["RadiusPaneKit"]),
  ],
  swiftLanguageModes: [.v6]
)
