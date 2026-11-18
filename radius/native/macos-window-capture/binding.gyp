{
  "targets": [
    {
      "target_name": "window_capture_bridge",
      "sources": [ "src/window_capture_bridge.mm" ],
      "xcode_settings": {
        "CLANG_ENABLE_OBJC_ARC": "YES",
        "CLANG_CXX_LANGUAGE_STANDARD": "c++20",
        "MACOSX_DEPLOYMENT_TARGET": "13.0",
        "OTHER_CPLUSPLUSFLAGS": [ "-std=c++20" ],
        "OTHER_LDFLAGS": [
          "-framework", "AppKit",
          "-framework", "CoreGraphics",
          "-framework", "ImageIO",
          "-framework", "UniformTypeIdentifiers",
          "-weak_framework", "ScreenCaptureKit"
        ]
      }
    }
  ]
}
