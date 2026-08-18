{
  "targets": [
    {
      "target_name": "macos_downloads_bridge",
      "sources": ["src/macos_downloads_bridge.mm"],
      "include_dirs": ["include"],
      "conditions": [
        [
          "OS=='mac'",
          {
            "xcode_settings": {
              "OTHER_CPLUSPLUSFLAGS": ["-ObjC++", "-std=c++17", "-fobjc-arc"],
              "OTHER_LDFLAGS": ["-framework AppKit"]
            }
          }
        ]
      ]
    }
  ]
}
