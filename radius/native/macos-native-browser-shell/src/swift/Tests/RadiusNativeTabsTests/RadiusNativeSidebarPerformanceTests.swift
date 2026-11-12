import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSidebarPerformanceTests: XCTestCase {
  private func state(ids: [Int] = [1, 2, 3], title: String = "One", active: Int = 1,
                     loading: Bool = false, pinned: Bool = false, audible: Bool = false,
                     groups: [RadiusNativeTabGroup] = [], width: Double = 248) -> RadiusNativeBrowserShellState {
    .init(shellId: "sidebar-performance", activeTabId: active, sidebarWidth: width,
      tabs: ids.map { .init(tabId: $0, title: $0 == 1 ? title : "Tab \($0)",
        active: $0 == active, pinned: $0 == 1 && pinned, loading: $0 == 1 && loading,
        audible: $0 == 1 && audible) },
      tabGroups: groups)
  }

  func testGroupDragCacheIgnoresPointerGeometryButInvalidatesProjectionInputs() throws {
    let groups = [RadiusNativeTabGroup(id: "g", name: "Group", tabIds: [1, 2])]
    let initial = state(groups: groups)
    let target = try XCTUnwrap(RadiusSidebarSceneBuilder.build(state: initial).rows.last)
    var cache = RadiusGroupDragProjectionCache()
    let drop = RadiusResolvedGroupDrop(targetItem: target, index: 1, targetPinned: false, targetSectionIndex: 0)
    let expected = try XCTUnwrap(cache.project(state: initial, groupId: "g", drop: drop, style: .radius))
    for sample in 0..<1_000 {
      let movingTarget = RadiusTabPresentationItem(id: target.id, kind: target.kind,
        tabIds: target.tabIds, groupId: target.groupId, title: target.title, active: target.active,
        pinned: target.pinned, collapsed: target.collapsed,
        frame: target.frame.offsetBy(dx: 0, dy: CGFloat(sample)))
      let samePlacement = RadiusResolvedGroupDrop(targetItem: movingTarget,
        index: 1, targetPinned: false, targetSectionIndex: 0)
      XCTAssertEqual(cache.project(state: initial, groupId: "g", drop: samePlacement, style: .radius), expected)
    }
    XCTAssertEqual(cache.buildCount, 1)

    let cases: [(RadiusNativeBrowserShellState, RadiusResolvedGroupDrop, RadiusNativeTabStyle)] = [
      (state(title: "Renamed", groups: groups), drop, .radius),
      (state(active: 2, groups: groups), drop, .radius),
      (state(groups: groups, width: 320), drop, .radius),
      (state(groups: [.init(id: "g", name: "Group", tabIds: [1, 2], collapsed: true)]), drop, .radius),
      (initial, .init(targetItem: nil, index: 0, targetPinned: true, targetSectionIndex: 0), .radius),
      (initial, .init(targetItem: nil, index: 0, targetPinned: true, targetSectionIndex: 1), .radius),
      (initial, drop, .sidebarBrowser),
    ]
    for (input, placement, style) in cases {
      _ = cache.project(state: initial, groupId: "g", drop: drop, style: .radius)
      let before = cache.buildCount
      XCTAssertEqual(cache.project(state: input, groupId: "g", drop: placement, style: style),
        RadiusGroupDragSceneProjector.project(state: input, groupId: "g", drop: placement, style: style))
      XCTAssertEqual(cache.buildCount, before + 1)
    }
    XCTAssertNil(cache.project(state: initial, groupId: "gone", drop: drop, style: .radius))
    let missingCount = cache.buildCount
    XCTAssertNil(cache.project(state: initial, groupId: "gone", drop: drop, style: .radius))
    XCTAssertEqual(cache.buildCount, missingCount)
    cache.reset()
    XCTAssertEqual(cache.buildCount, 0)
    XCTAssertEqual(cache.project(state: initial, groupId: "g", drop: drop, style: .radius), expected)
    XCTAssertEqual(cache.buildCount, 1)
  }

  private func favicon(_ color: NSColor) throws -> String {
    let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 16, pixelsHigh: 16,
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
    let rgb = try XCTUnwrap(color.usingColorSpace(.deviceRGB))
    let pixels = try XCTUnwrap(bitmap.bitmapData)
    for y in 0..<16 { for x in 0..<16 {
      let offset = y * bitmap.bytesPerRow + x * 4
      pixels[offset] = UInt8((rgb.redComponent * 255).rounded())
      pixels[offset + 1] = UInt8((rgb.greenComponent * 255).rounded())
      pixels[offset + 2] = UInt8((rgb.blueComponent * 255).rounded())
      pixels[offset + 3] = 255
    } }
    return "data:image/png;base64," + (try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))).base64EncodedString()
  }

  func testFaviconCacheReusesImagesAndInvalidatesSourceAndFallbackAppearance() throws {
    let cache = RadiusNativeTabFaviconImageCache()
    let source = try favicon(.red)
    let first = try XCTUnwrap(cache.image(fromDataURI: source))
    for _ in 0..<100 { XCTAssertTrue(cache.image(fromDataURI: source) === first) }
    XCTAssertEqual(cache.debugDecodeCount, 1)
    let next = try XCTUnwrap(cache.image(fromDataURI: favicon(.blue)))
    XCTAssertFalse(next === first)
    XCTAssertEqual(cache.debugDecodeCount, 2)
    for _ in 0..<100 { XCTAssertNil(cache.image(fromDataURI: "data:image/png;base64,invalid")) }
    XCTAssertEqual(cache.debugDecodeCount, 3, "Failed decodes must also be memoized")
    XCTAssertNil(cache.image(fromDataURI: nil))
    XCTAssertNotNil(cache.image(fromDataURI: source))
    XCTAssertEqual(cache.debugDecodeCount, 4)

    let light = RadiusNativeFaviconFallbackResolver.resolve(active: false, dark: false, containerSize: 16)
    let fallback = cache.fallbackImage(light)
    for _ in 0..<100 { XCTAssertTrue(cache.fallbackImage(light) === fallback) }
    XCTAssertFalse(cache.fallbackImage(.resolveForTest(dark: true, size: 16)) === fallback)
    let larger = cache.fallbackImage(.resolveForTest(dark: true, size: 20))
    XCTAssertEqual(larger.size, CGSize(width: 20, height: 20))
  }

  private func item(segments: [RadiusTabSegmentPresentation] = []) -> RadiusTabPresentationItem {
    .init(id: "row", kind: .tab, tabIds: segments.isEmpty ? [1] : segments.map(\.tabId),
      groupId: nil, title: "Tab", active: false, pinned: false, collapsed: false,
      segments: segments, frame: .init(x: 8, y: 8, width: 240, height: 34))
  }

  private func apply(_ row: RadiusNativeTabRowView, item: RadiusTabPresentationItem,
                     source: String, dark: Bool = false) {
    row.applyPresentation(item: item, tab: .init(tabId: 1, title: item.title, favicons: [source]),
      group: nil, accentColor: .systemBlue, dark: dark, metrics: .radiusDefaults,
      visualStyle: .radiusDefaults, motion: .radiusDefaults)
  }

  func testHoverAndMetadataChangesKeepTheDecodedRowFavicon() throws {
    let source = try favicon(.red)
    let row = RadiusNativeTabRowView(item: item())
    apply(row, item: item(), source: source)
    let icon = try XCTUnwrap(row.subviews.compactMap { $0 as? RadiusNativeTabFaviconView }.first)
    let original = try XCTUnwrap(icon.image)
    for _ in 0..<100 {
      row.mouseEntered(with: NSEvent())
      XCTAssertTrue(icon.image === original)
      row.mouseExited(with: NSEvent())
      XCTAssertTrue(icon.image === original)
    }
    apply(row, item: item(), source: source, dark: true)
    XCTAssertTrue(icon.image === original)
    apply(row, item: item(), source: try favicon(.blue))
    XCTAssertFalse(icon.image === original)
  }

  func testSplitConfigurationRendersEachChangedSegmentOnceAndKeepsSiblingImages() throws {
    let source = try favicon(.red)
    func segment(_ id: Int, title: String = "Tab", active: Bool = false) -> RadiusTabSegmentPresentation {
      .init(id: "cell:\(id)", tabId: id, title: title, active: active, loading: false,
        audible: false, muted: false, favicons: [source])
    }
    let initial = item(segments: [segment(1), segment(2)])
    let row = RadiusNativeTabRowView(item: initial)
    apply(row, item: initial, source: source)
    let before = row.debugSplitPresentationUpdateCounts
    let images = descendants(row).compactMap { ($0 as? RadiusNativeTabFaviconView)?.image }
    let changed = item(segments: [segment(1, title: "Renamed", active: true), segment(2)])
    apply(row, item: changed, source: source, dark: true)
    for id in ["cell:1", "cell:2"] {
      XCTAssertEqual(row.debugSplitPresentationUpdateCounts[id], (before[id] ?? 0) + 1)
    }
    let after = row.debugSplitPresentationUpdateCounts
    for _ in 0..<100 { apply(row, item: changed, source: source, dark: true) }
    XCTAssertEqual(row.debugSplitPresentationUpdateCounts, after)
    // An accent-only update belongs to the row; equal split inputs do no work.
    row.accentColor = .systemRed
    XCTAssertEqual(row.debugSplitPresentationUpdateCounts, after)
    let nextImages = descendants(row).compactMap { ($0 as? RadiusNativeTabFaviconView)?.image }
    XCTAssertEqual(images.count, nextImages.count)
    for (a, b) in zip(images, nextImages) { XCTAssertTrue(a === b) }
    let labels = descendants(row).compactMap { $0 as? RadiusNativeInlineTabTitle }
    XCTAssertTrue(labels.contains { $0.stringValue == "Renamed" })
  }

  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  func testAccessibilityKeyTracksSplitTopologyAndReplacementViews() {
    let originalView = NSView(), replacementView = NSView()
    func segment(_ id: String, title: String = "Tab", active: Bool = false) -> RadiusTabSegmentPresentation {
      .init(id: id, tabId: id == "first" ? 1 : 2, title: title, active: active,
        loading: active, audible: false, muted: false, favicons: active ? ["changed"] : [])
    }
    func key(_ segments: [RadiusTabSegmentPresentation], view: NSView) -> RadiusNativeSidebarAccessibilityKey {
      let scene = RadiusSidebarScene(pinnedRows: [], rows: [item(segments: segments)],
        chromeItems: [], groupSurfaces: [], pinnedSectionHeight: 0,
        projectsHeaderTop: 90, scrollContentHeight: 100)
      return .init(scene: scene, rowIdentity: { _ in ObjectIdentifier(view) }, chromeIdentity: { _ in nil })
    }
    let initial = key([segment("first"), segment("second")], view: originalView)
    XCTAssertEqual(initial, key([segment("first", title: "Renamed", active: true), segment("second")], view: originalView))
    XCTAssertNotEqual(initial, key([segment("first")], view: originalView))
    XCTAssertNotEqual(initial, key([segment("first"), segment("replacement")], view: originalView))
    XCTAssertNotEqual(initial, key([segment("first"), segment("second")], view: replacementView))
  }

  func testMetadataAndSelectionDoNotRebuildAccessibilityButStructuralChangesDo() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let canvas = NSView(frame: .init(x: 0, y: 0, width: 1000, height: 700))
    window.contentView = canvas
    let source = NSView(frame: canvas.bounds)
    canvas.addSubview(source)
    let suite = "SidebarPerformanceTests.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let controller = RadiusNativeBrowserShellController(sourceView: source, state: state(), intentHandler: { _ in },
      sidebarPreferenceStore: .init(defaults: defaults))
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    let list = try XCTUnwrap(descendants(canvas).first { $0.accessibilityIdentifier() == "radius.native-shell.tab-list" })
    let firstChildren = try XCTUnwrap(list.accessibilityChildren() as? [NSView])
    let initial = controller.debugAccessibilityStructureUpdateCount
    for iteration in 0..<10 {
      controller.update(state: state(title: "Title \(iteration)", active: iteration % 2 + 1, loading: iteration % 2 == 0))
      XCTAssertEqual(controller.debugAccessibilityStructureUpdateCount, initial)
      XCTAssertEqual((list.accessibilityChildren() as? [NSView])?.map(ObjectIdentifier.init), firstChildren.map(ObjectIdentifier.init))
      let selected = try XCTUnwrap((list.accessibilitySelectedChildren() as? [NSView])?.first)
      XCTAssertEqual(selected.accessibilityIdentifier(), "radius.native-shell.tab.\(iteration % 2 + 1)")
    }
    let row = try XCTUnwrap(descendants(canvas).first { $0.accessibilityIdentifier() == "radius.native-shell.tab.1" })
    XCTAssertEqual(row.accessibilityLabel(), "Title 9")
    controller.update(state: state(audible: true), animated: false)
    XCTAssertEqual(controller.debugAccessibilityStructureUpdateCount, initial)
    XCTAssertFalse(row.accessibilityChildren()?.isEmpty ?? true, "Audio controls remain accessible without rebuilding the list")
    controller.update(state: state(ids: [3, 2, 1]), animated: false)
    XCTAssertEqual(controller.debugAccessibilityStructureUpdateCount, initial + 1)
    let reordered = (list.accessibilityChildren() as? [NSView])?.compactMap { ($0 as? RadiusNativeTabRowView)?.item.tabIds.first }
    XCTAssertEqual(reordered, [3, 2, 1])
    controller.update(state: state(ids: [2, 1], pinned: true), animated: false)
    XCTAssertEqual(controller.debugAccessibilityStructureUpdateCount, initial + 2)
    let remaining = (list.accessibilityChildren() as? [NSView])?.compactMap { ($0 as? RadiusNativeTabRowView)?.item.tabIds.first }
    XCTAssertEqual(remaining, [1, 2])
    XCTAssertFalse(window.isVisible, "The fixture never appears on the user's desktop")
  }
}

private extension RadiusNativeFaviconFallbackStyle {
  static func resolveForTest(dark: Bool, size: Double) -> Self {
    RadiusNativeFaviconFallbackResolver.resolve(active: false, dark: dark, containerSize: size)
  }
}
