import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeFileIconTests: XCTestCase {
  func testRecognizableLanguagesAndFilenamePrecedence() {
    let cases = ["src/PLAN.PY": "python", "src/App.tsx": "react", "app.jsx": "react",
      "file.ts": "typescript", "main.js": "javascript", "main.swift": "swift", "main.rs": "rust",
      "README.md": "markdown", "verify-pi.sh": "shell", "pi-source.json": "json",
      "Cargo.toml": "rust", "config.toml": "config", "pyproject.toml": "python",
      "Dockerfile.dev": "docker", ".env.local": "config", "src/style.css.map": "css",
      "archive.tar.gz": "zip", "C:\\src\\main.PY": "python", "build.zig": "zig"]
    for (name, expected) in cases { XCTAssertEqual(RadiusNativeFileIcon.resolve(path: name).glyph, expected, name) }
    XCTAssertEqual(RadiusNativeFileIcon.resolve(path: "notDockerfile.txt").glyph, "default")
    XCTAssertEqual(RadiusNativeFileIcon.resolve(path: "my.env.local").badge, "LOC")
  }

  func testAllCatalogEntriesAreResolvableAndHaveArtwork() throws {
    XCTAssertGreaterThanOrEqual(RadiusNativeFileIconCatalog.extensions.count, 300)
    for (key, value) in RadiusNativeFileIconCatalog.extensions {
      XCTAssertEqual(RadiusNativeFileIcon.resolve(path: "sample." + key), .init(catalogValue: value), key)
    }
    for (key, value) in RadiusNativeFileIconCatalog.filenames {
      XCTAssertEqual(RadiusNativeFileIcon.resolve(path: key), .init(catalogValue: value), key)
    }
    for (key, value) in RadiusNativeFileIconCatalog.prefixes where RadiusNativeFileIconCatalog.filenames[key] == nil {
      XCTAssertEqual(RadiusNativeFileIcon.resolve(path: key), .init(catalogValue: value), key)
    }
    for value in Array(RadiusNativeFileIconCatalog.extensions.values) + Array(RadiusNativeFileIconCatalog.filenames.values) {
      let icon = RadiusNativeFileIcon(catalogValue: value)
      XCTAssertNotNil(RadiusNativeFileIconView.outline(for: icon.glyph), value)
    }
  }

  func testEveryOutlineIsCenteredAndFitsTheSameInkSquare() throws {
    for key in RadiusNativeFileIconCatalog.paths.keys {
      let path = try XCTUnwrap(RadiusNativeFileIconView.outline(for: key), key)
      let box = path.boundingBoxOfPath
      XCTAssertFalse(box.isEmpty, key)
      XCTAssertTrue(box.width.isFinite && box.height.isFinite, key)
      XCTAssertEqual(box.midX, 8, accuracy: 0.01, key)
      XCTAssertEqual(box.midY, 8, accuracy: 0.01, key)
      XCTAssertEqual(max(box.width, box.height), 16, accuracy: 0.02, key)
    }
  }

  func testUnknownExtensionsAndExtensionlessNamesHaveBoundedFallbacks() {
    for name in ["file.unknownextension", "file.ASTRO", "file.123", "file.🔥", "file.ßßß", "file.", "README", "", ".secret"] {
      let icon = RadiusNativeFileIcon.resolve(path: name)
      XCTAssertNotNil(RadiusNativeFileIconView.outline(for: icon.glyph))
      XCTAssertLessThanOrEqual(icon.badge?.count ?? 0, 6)
    }
    XCTAssertEqual(RadiusNativeFileIcon.resolve(path: "file.unknownextension").badge, "UNK")
    XCTAssertNil(RadiusNativeFileIcon.resolve(path: "README").badge)
    XCTAssertNil(RadiusNativeFileIconView.outline(for: "not-a-bundled-outline"))
  }

  func testEveryToneMeetsContrastAgainstBothTileEndpoints() {
    func luminance(_ color: NSColor) -> CGFloat {
      let c = color.usingColorSpace(.sRGB)!
      func linear(_ x: CGFloat) -> CGFloat { x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4) }
      return 0.2126 * linear(c.redComponent) + 0.7152 * linear(c.greenComponent) + 0.0722 * linear(c.blueComponent)
    }
    for dark in [false, true] {
      for contrast in [false, true] {
        for tone in ["blue", "green", "orange", "pink", "purple", "red", "yellow", "grey", "white", "ignore", "seti-primary"] {
          let ink = luminance(RadiusNativeFileIconView.color(tone: tone, dark: dark, increasedContrast: contrast))
          let endpoints = RadiusNativeFileIconView.tileColors(dark: dark)
          for endpoint in [endpoints.0, endpoints.1] {
            let surface = luminance(endpoint)
            XCTAssertGreaterThanOrEqual((max(ink, surface) + 0.05) / (min(ink, surface) + 0.05), contrast ? 4.5 : 3, "\(tone), dark=\(dark)")
          }
        }
      }
    }
  }

  private func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }

  func testActualRowsKeepColorGeometryAndClickOwnershipDuringSelectionAndReuse() throws {
    let names = ["plan.py", "README.md", "vendor-pi.sh", "App.tsx", "pi-source.json", "main.swift", "config.toml", "styles.css"]
    for dark in [false, true] {
      for width: CGFloat in [360, 720] {
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 760), styleMask: [.borderless], backing: .buffered, defer: false)
        let editor = RadiusNativeOmniboxEditorView(frame: .zero); editor.commandPalette = true
        window.contentView?.addSubview(editor)
        var events: [RadiusNativeOmniboxInputEvent] = []
        let picker = RadiusNativeOmniboxSuggestion(id: "files", title: "Open File Picker", type: "radius-command",
          actionId: "open-file-picker", subaction: .init(id: "files:only", label: "Files", placeholder: "Search files in project…"))
        XCTAssertTrue(editor.show(request: .init(promptId: "icons", anchorRect: .init(x: 30, y: 30, width: Double(width), height: 456),
          initialValue: "", appearance: dark ? "dark" : "light", actions: [picker], initialActionsMode: true),
          onInput: { events.append($0) }, onResolve: { _ in }))
        defer { editor.dismissActiveSession() }
        XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertNewline(_:))))
        let childRequest = try XCTUnwrap(events.last?.subaction)
        let rows = names.map { RadiusNativeOmniboxSuggestion(id: $0, title: $0, subtitle: "src/" + $0,
          type: "radius-command", actionId: "files.open:src/" + $0) }
        XCTAssertTrue(editor.update(.init(suggestions: rows, subaction: childRequest)))
        editor.layoutSubtreeIfNeeded()
        let icons = descendants(editor).compactMap { $0 as? RadiusNativeFileIconView }.filter { !$0.isHidden }
        XCTAssertEqual(icons.count, names.count)
        let frames = icons.map(\.frame)
        let descriptors = icons.map(\.descriptor)
        for icon in icons {
          let row = try XCTUnwrap(icon.superview)
          XCTAssertEqual(icon.frame.size, .init(width: 24, height: 24))
          XCTAssertEqual(icon.frame.midX, 22)
          XCTAssertEqual(icon.frame.midY, row.bounds.midY)
          let title = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first)
          XCTAssertEqual(title.frame.minX, 44)
          XCTAssertEqual(title.frame.minX - icon.frame.maxX, 10)
          let point = row.convert(NSPoint(x: icon.frame.midX, y: icon.frame.midY), to: row.superview)
          XCTAssertTrue(row.hitTest(point) === row)
        }
        XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveDown(_:))))
        XCTAssertEqual(editor.debugSelectedIndex, 1)
        XCTAssertEqual(icons.map(\.frame), frames)
        XCTAssertEqual(icons.map(\.descriptor), descriptors)
        try render(editor, name: "picker-\(dark ? "dark" : "light")-\(Int(width))")
        // Selection events do not request new file data. Reply to the original
        // child request, not the subsequent keyboard-selection notification.
        XCTAssertTrue(editor.update(.init(suggestions: [picker], subaction: childRequest)))
        XCTAssertTrue(descendants(editor).compactMap { $0 as? RadiusNativeFileIconView }.allSatisfy(\.isHiddenOrHasHiddenAncestor))
        XCTAssertFalse(window.isVisible)
      }
    }
  }

  func testRenderCatalogInBothThemesAndScales() throws {
    let examples = ["main.py", "main.js", "main.ts", "App.tsx", "README.md", "run.sh", "main.swift", "main.rs",
      "main.go", "main.rb", "main.java", "main.c", "main.cpp", "main.cs", "main.php", "main.lua",
      "main.kt", "main.dart", "main.zig", "app.vue", "app.svelte", "style.css", "style.scss", "index.html",
      "data.json", "config.toml", "config.yaml", "query.sql", "Dockerfile", ".gitignore", "package.json", ".env.local",
      "photo.png", "photo.svg", "report.pdf", "notes.docx", "table.xlsx", "sound.mp3", "movie.mp4", "archive.zip",
      "font.woff2", "LICENSE", "main.astro", "file.xyz", "README", "file.ßßß", "data.ipynb", "tsconfig.json"]
    for dark in [false, true] {
      let view = NSView(frame: CGRect(x: 0, y: 0, width: 640, height: 456))
      view.wantsLayer = true
      view.layer?.backgroundColor = (dark ? NSColor(white: 0.14, alpha: 1) : NSColor(white: 0.95, alpha: 1)).cgColor
      for (index, name) in examples.enumerated() {
        let x = CGFloat(index % 4) * 156 + 16, y = 420 - CGFloat(index / 4) * 36
        let icon = RadiusNativeFileIconView(frame: CGRect(x: x, y: y, width: 24, height: 24))
        icon.configure(.resolve(path: name), dark: dark, increasedContrast: false)
        view.addSubview(icon)
        let label = NSTextField(labelWithString: name)
        label.font = .systemFont(ofSize: 11); label.textColor = dark ? .white : .black
        label.frame = CGRect(x: x + 34, y: y + 4, width: 118, height: 18)
        view.addSubview(label)
      }
      try render(view, name: "catalog-\(dark ? "dark" : "light")")
    }
  }

  private func render(_ view: NSView, name: String) throws {
    guard let directory = ProcessInfo.processInfo.environment["RADIUS_FILE_ICONS_RENDER_DIR"] else { return }
    view.layoutSubtreeIfNeeded()
    for scale in [1, 2] {
      let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(view.bounds.width) * scale,
        pixelsHigh: Int(view.bounds.height) * scale, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
        isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
      bitmap.size = view.bounds.size
      view.cacheDisplay(in: view.bounds, to: bitmap)
      try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(
        to: URL(fileURLWithPath: directory).appendingPathComponent("\(name)@\(scale)x.png"))
    }
  }
}
