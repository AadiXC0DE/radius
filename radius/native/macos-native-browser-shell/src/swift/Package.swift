// swift-tools-version: 6.2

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
    .target(name: "CElectronNativeBrowser"),
    .target(name: "RadiusBrowserBridge", dependencies: ["CElectronNativeBrowser"],
            swiftSettings: [.swiftLanguageMode(.v6)]),
    .target(name: "RadiusSessionPersistence", dependencies: ["RadiusBrowserBridge"],
            swiftSettings: [.swiftLanguageMode(.v6)]),
    .target(name: "RadiusBrowserWindow", dependencies: ["RadiusBrowserBridge", "RadiusSessionPersistence"],
            swiftSettings: [.swiftLanguageMode(.v6)]),
    .target(
      name: "RadiusNativeTabs",
      dependencies: ["Motion", "RadiusBrowserBridge", "RadiusBrowserWindow", "RadiusSessionPersistence"]
    ),
    .testTarget(name: "RadiusBrowserBridgeTests", dependencies: ["RadiusBrowserBridge", "RadiusBrowserWindow", "RadiusNativeTabs", "RadiusSessionPersistence", "CElectronNativeBrowser"]),
    .testTarget(name: "RadiusSessionPersistenceTests", dependencies: ["RadiusSessionPersistence", "RadiusBrowserBridge", "CElectronNativeBrowser"],
                resources: [.copy("Fixtures")]),
    .testTarget(
      name: "RadiusNativeTabsTests",
      dependencies: ["RadiusNativeTabs"],
      resources: [.copy("Fixtures")]
    ),
  ],
  swiftLanguageModes: [.v5]
)
