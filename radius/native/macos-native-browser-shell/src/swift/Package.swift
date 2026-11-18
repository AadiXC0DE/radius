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
    .package(path: "../../../pane-kit"),
    .package(
      url: "https://github.com/b3ll/Motion.git",
      revision: "c9a57f9d2b9d0a1e1b905753175e75a422d381d5"
    ),
  ],
  targets: [
    .target(name: "CRadiusPanePreview", cxxSettings: [.unsafeFlags(["-fobjc-arc"])], linkerSettings: [
      .linkedFramework("AppKit"), .linkedFramework("QuartzCore")
    ]),
    .target(name: "CElectronNativeBrowser"),
    .target(name: "RadiusBrowserBridge", dependencies: ["CElectronNativeBrowser"],
            swiftSettings: [.swiftLanguageMode(.v6)]),
    .target(name: "RadiusSessionPersistence", dependencies: ["RadiusBrowserBridge"],
            swiftSettings: [.swiftLanguageMode(.v6)]),
    .target(name: "RadiusBrowserWindow", dependencies: ["RadiusBrowserBridge", "RadiusSessionPersistence"],
            swiftSettings: [.swiftLanguageMode(.v6)]),
    .target(
      name: "RadiusNativeTabs",
      dependencies: ["Motion", "RadiusBrowserBridge", "RadiusBrowserWindow", "RadiusSessionPersistence", "CRadiusPanePreview",
                     .product(name: "RadiusPaneKit", package: "pane-kit")]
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
