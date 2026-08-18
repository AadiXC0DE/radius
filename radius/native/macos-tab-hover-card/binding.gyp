{
  "targets": [
    {
      "target_name": "tab_hover_card_bridge",
      "sources": [ "src/tab_hover_card_bridge.mm" ],
      "xcode_settings": {
        "CLANG_ENABLE_OBJC_ARC": "YES",
        "CLANG_CXX_LANGUAGE_STANDARD": "c++20",
        "MACOSX_DEPLOYMENT_TARGET": "13.0",
        "OTHER_CPLUSPLUSFLAGS": [ "-std=c++20" ],
        "OTHER_LDFLAGS": [
          "-framework", "AppKit",
          "-framework", "QuartzCore"
        ]
      }
    }
  ]
}
