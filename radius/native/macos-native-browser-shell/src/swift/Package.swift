// swift-tools-version: 5.9

import PackageDescription

let package = Package(
  name: "RadiusNativeTabs",
  platforms: [
    .macOS(.v13),
  ],
  products: [
    .library(
      name: "RadiusNativeTabs",
      type: .dynamic,
      targets: ["RadiusNativeTabs"]
    ),
  ],
  dependencies: [
    .package(
      url: "https://github.com/b3ll/Motion.git",
      revision: "c9a57f9d2b9d0a1e1b905753175e75a422d381d5"
    ),
  ],
  targets: [
    .target(
      name: "RadiusNativeTabs",
      dependencies: ["Motion"]
    ),
    .testTarget(
      name: "RadiusNativeTabsTests",
      dependencies: ["RadiusNativeTabs"]
    ),
  ],
  swiftLanguageVersions: [.v5]
)
