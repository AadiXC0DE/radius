{
  "targets": [
    {
      "target_name": "native_browser_shell_bridge",
      "sources": [ "src/native_browser_shell_bridge.mm" ],
      "actions": [
        {
          "action_name": "build_radius_native_tabs_swift",
          "inputs": [
            "src/swift/Package.swift",
            "src/swift/Package.resolved",
            "src/swift/build-for-node.sh",
            "src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift",
            "src/swift/Sources/RadiusNativeTabs/RadiusNativeTabsCBridge.swift",
            "src/swift/Sources/RadiusNativeTabs/RadiusTabLayout.swift",
            "src/swift/Sources/RadiusNativeTabs/RadiusTabModels.swift",
            "src/swift/Sources/RadiusNativeTabs/RadiusTabMotion.swift"
          ],
          "outputs": [
            "<(module_root_dir)/build/swift/libRadiusNativeTabs.dylib"
          ],
          "action": [
            "/bin/zsh",
            "<(module_root_dir)/src/swift/build-for-node.sh",
            "<(module_root_dir)/build/swift"
          ]
        }
      ],
      "libraries": [
        "<(module_root_dir)/build/swift/libRadiusNativeTabs.dylib"
      ],
      "copies": [
        {
          "destination": "<(PRODUCT_DIR)",
          "files": [
            "<(module_root_dir)/build/swift/libRadiusNativeTabs.dylib"
          ]
        }
      ],
      "xcode_settings": {
        "CLANG_ENABLE_OBJC_ARC": "YES",
        "CLANG_CXX_LANGUAGE_STANDARD": "c++20",
        "MACOSX_DEPLOYMENT_TARGET": "13.0",
        "LD_RUNPATH_SEARCH_PATHS": [ "@loader_path" ],
        "OTHER_CPLUSPLUSFLAGS": [ "-std=c++20" ],
        "OTHER_LDFLAGS": [
          "-framework", "AppKit",
          "-framework", "QuartzCore",
          "-Wl,-rpath,@loader_path"
        ]
      }
    }
  ]
}
