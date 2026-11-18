import AppKit
import QuartzCore
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeTabFaviconTests: XCTestCase {
  func testImportedImageCornersMatchFallbackAtEverySizeWithoutClippingActivity() async throws {
    try await MainActor.run {
      let icon = RadiusNativeTabFaviconView(frame: .zero)
      icon.image = NSImage(size: CGSize(width: 32, height: 32))
      for size: CGFloat in [12, 16, 18, 24, 32] {
        icon.frame = CGRect(x: 0, y: 0, width: size, height: size)
        icon.layout()
        let image = try XCTUnwrap(icon.subviews.first as? NSImageView)
        XCTAssertTrue(image.layer?.masksToBounds == true)
        for dark in [false, true] { for active in [false, true] {
          XCTAssertEqual(image.layer?.cornerRadius,
            CGFloat(RadiusNativeFaviconFallbackResolver.resolve(active: active, dark: dark, containerSize: size).cornerRadius))
        }}
        XCTAssertFalse(icon.layer?.masksToBounds == true, "streaming dots are outside the image-only clip")
      }
    }
  }
  func testActivityMetadataDecodesAndOldSnapshotsStillDecode() throws {
    let decoder = JSONDecoder()
    let streaming = try decoder.decode(RadiusNativeTab.self,
      from: Data(#"{"tabId":1,"faviconStatus":"streaming","loading":false}"#.utf8))
    XCTAssertEqual(streaming.faviconStatus, .streaming)
    XCTAssertFalse(streaming.loading)
    XCTAssertEqual(try decoder.decode(RadiusNativeTab.self,
      from: JSONEncoder().encode(streaming)), streaming)
    XCTAssertNil(try decoder.decode(RadiusNativeTab.self, from: Data(#"{"tabId":1}"#.utf8)).faviconStatus)
  }

  func testNativeKeyframesMatchTheExistingThreeDotActivityNotTheInteractionDuration() {
    for index in 0..<3 {
      let animation = RadiusNativeChatActivityMotion.animation(index: index, epoch: 10)
      XCTAssertEqual(animation.duration, 0.9)
      XCTAssertEqual(animation.beginTime, 10 + Double(index) * 0.12, accuracy: 0.0001)
      XCTAssertEqual(animation.repeatCount, .infinity)
      let frames = animation.animations!.compactMap { $0 as? CAKeyframeAnimation }
      XCTAssertEqual(frames.map(\.keyPath), ["transform.translation.y", "opacity"])
      XCTAssertEqual(frames[0].values as? [Int], [0, -8, 0, 0])
      XCTAssertEqual((frames[1].values as? [NSNumber])?.map(\.doubleValue), [0.45, 1, 0.45, 0.45])
      XCTAssertEqual(frames[0].keyTimes, [0, 0.35, 0.7, 1])
    }
  }

  /// Opt-in compositor smoke test; never opens a window on the user's display.
  /// Run through macos-virtual-display-lab's virtual-display-run.
  func testCompositorMovesDotsOnAnIsolatedDisplay() async throws {
    let env = ProcessInfo.processInfo.environment
    guard let display = env["CODEX_VIRTUAL_DISPLAY_ID"].flatMap(UInt32.init) else {
      throw XCTSkip("requires an isolated virtual-display lease")
    }
    try await MainActor.run {
      guard let screen = NSScreen.screens.first(where: {
        ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display
      }) else { return XCTFail("leased display is missing") }
      XCTAssertNotEqual(screen, NSScreen.screens.first, "must not use the user's primary display")
      let expected = CGRect(
        x: Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_X"]!)!,
        y: Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_Y"]!)!,
        width: Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_WIDTH"]!)!,
        height: Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_HEIGHT"]!)!)
      XCTAssertEqual(screen.frame, expected)
      guard screen.frame == expected, screen != NSScreen.screens.first else { return }
      _ = NSApplication.shared
      let window = NSWindow(contentRect: CGRect(x: screen.frame.minX + 40,
        y: screen.frame.minY + 40, width: 320, height: 120),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      guard screen.frame.contains(window.frame) else { return XCTFail("window escaped the lease") }
      let icon = RadiusNativeTabFaviconView(frame: CGRect(x: 32, y: 32, width: 48, height: 48))
      window.contentView!.addSubview(icon)
      icon.setActivity(.streaming, dark: false)
      window.orderFrontRegardless()
      NSApplication.shared.unhideWithoutActivation()
      func pump(_ seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
      }
      pump(0.1)
      XCTAssertTrue(window.isVisible)
      XCTAssertTrue(window.occlusionState.contains(.visible))
      let dot = try XCTUnwrap(try activityDots(in: icon).first)
      if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
        XCTAssertTrue(icon.isAnimating, "showing the window starts activity without a metadata update")
        let start = try XCTUnwrap(dot.animation(forKey: RadiusNativeChatActivityMotion.animationKey)).beginTime
        var positions: [CGFloat] = []
        for index in 0..<12 {
          icon.setActivity(.streaming, dark: false)
          pump(0.06)
          positions.append(dot.presentation()?.transform.m42 ?? 0)
          XCTAssertEqual(dot.animation(forKey: RadiusNativeChatActivityMotion.animationKey)?.beginTime, start)
          if let directory = env["RADIUS_CHAT_FAVICON_CAPTURE_DIR"], [2, 7].contains(index) {
            try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
            let capture = Process()
            capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
            capture.arguments = ["-x", "-o", "-l", String(window.windowNumber), "\(directory)/frame-\(index).png"]
            try capture.run()
            capture.waitUntilExit()
            XCTAssertEqual(capture.terminationStatus, 0)
          }
        }
        XCTAssertGreaterThan((positions.max() ?? 0) - (positions.min() ?? 0), 4,
          "the compositor must actually move the dots across frames")
        print("chat favicon compositor y samples: \(positions)")
      }
      icon.isHidden = true
      pump(0.04)
      XCTAssertFalse(icon.isAnimating)
      icon.isHidden = false
      pump(0.04)
      XCTAssertEqual(icon.isAnimating, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
      icon.setActivity(.streaming, dark: true, reducedMotion: true)
      pump(0.04)
      XCTAssertFalse(icon.isAnimating)
      icon.setActivity(.done, dark: true)
      XCTAssertFalse(icon.isStreaming)
      XCTAssertFalse(icon.isAnimating)
      icon.setActivity(.streaming, dark: false)
      pump(0.04)
      window.orderOut(nil)
      pump(0.04)
      XCTAssertFalse(icon.isAnimating, "ordering the window out must stop activity")
    }
  }

  @MainActor
  private func activityDots(in icon: RadiusNativeTabFaviconView) throws -> [CALayer] {
    let activity = try XCTUnwrap(icon.layer?.sublayers?.first {
      $0.name == RadiusNativeChatActivityMotion.animationKey
    })
    return try XCTUnwrap(activity.sublayers)
  }

  func testLayerLifecycleDoesNotRestartOnMetadataRefreshAndStopsWhenFinishedHiddenOrReduced() async throws {
    try await MainActor.run {
      let icon = RadiusNativeTabFaviconView(frame: CGRect(x: 0, y: 0, width: 16, height: 16))
      let stillImage = NSImage(size: CGSize(width: 16, height: 16))
      icon.image = stillImage
      icon.setActivity(.streaming, dark: false)
      icon.layoutSubtreeIfNeeded()
      XCTAssertTrue(icon.isStreaming)
      XCTAssertFalse(icon.isAnimating, "detached views must not animate")
      XCTAssertNil(icon.hitTest(.zero), "activity must not intercept tab clicks or drags")
      icon.synchronizeAnimation(presented: true)
      XCTAssertEqual(icon.isAnimating, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
      let dots = try activityDots(in: icon)
      let starts = dots.map { $0.animation(forKey: RadiusNativeChatActivityMotion.animationKey)?.beginTime }
      for _ in 0..<100 { icon.synchronizeAnimation(presented: true) }
      XCTAssertEqual(dots.map { $0.animation(forKey: RadiusNativeChatActivityMotion.animationKey)?.beginTime }, starts)
      icon.synchronizeAnimation(presented: false)
      XCTAssertFalse(icon.isAnimating)
      icon.setActivity(.streaming, dark: true, reducedMotion: true)
      icon.synchronizeAnimation(presented: true)
      XCTAssertTrue(icon.isStreaming, "Reduce Motion retains a static activity indicator")
      XCTAssertFalse(icon.isAnimating)
      XCTAssertEqual(dots.first?.backgroundColor, nil)
      XCTAssertEqual((dots.first as? CAShapeLayer)?.fillColor, NSColor.white.cgColor)
      icon.setActivity(.done, dark: true)
      icon.synchronizeAnimation(presented: true)
      XCTAssertFalse(icon.isStreaming)
      XCTAssertFalse(icon.isAnimating)
      XCTAssertTrue(icon.image === stillImage, "completion reveals the supplied unread/conversation image")
      XCTAssertFalse(icon.subviews[0].isHidden)
      icon.setActivity(nil, dark: false)
      XCTAssertFalse(icon.isAnimating)
    }
  }

  @MainActor
  private func icons(in view: NSView) -> [RadiusNativeTabFaviconView] {
    view.subviews.flatMap { child in
      (child as? RadiusNativeTabFaviconView).map { [$0] } ?? icons(in: child)
    }
  }

  func testOrdinaryPinnedGroupedAndSplitRowsUseNativeActivityWithoutTrailingSpinner() async {
    await MainActor.run {
      for pinned in [false, true] {
        for grouped in [false, true] {
          let item = RadiusTabPresentationItem(id: "tab:1", kind: pinned ? .pinnedTab : .tab,
            tabIds: [1], groupId: grouped ? "group" : nil, title: "Working",
            active: true, pinned: pinned, collapsed: false,
            frame: CGRect(x: 0, y: 0, width: 240, height: 34))
          let row = RadiusNativeTabRowView(item: item)
          row.applyPresentation(item: item,
            tab: .init(tabId: 1, title: "Working", faviconStatus: .streaming), group: nil,
            accentColor: .systemBlue, dark: false, metrics: .radiusDefaults,
            visualStyle: .radiusDefaults, motion: .radiusDefaults)
          XCTAssertEqual(icons(in: row).filter(\.isStreaming).count, 1)
          XCTAssertTrue(row.subviews.compactMap { $0 as? NSProgressIndicator }.isEmpty)
        }
      }
      let segments: [RadiusTabSegmentPresentation] = [
        .init(id: "cell:1", tabId: 1, title: "Working", active: false,
          loading: false, audible: false, muted: false, favicons: [], faviconStatus: .streaming),
        .init(id: "cell:2", tabId: 2, title: "Finished", active: true,
          loading: false, audible: false, muted: false, favicons: [], faviconStatus: .done),
      ]
      let item = RadiusTabPresentationItem(id: "split", kind: .tab, tabIds: [1, 2],
        groupId: nil, title: "Working", active: true, pinned: false, collapsed: false,
        segments: segments, frame: CGRect(x: 0, y: 0, width: 280, height: 34))
      let row = RadiusNativeTabRowView(item: item)
      XCTAssertEqual(icons(in: row).filter(\.isStreaming).count, 1)
      let header = RadiusNativeSplitTitleHeader(frame: item.frame)
      header.update(tab: .init(tabId: 1, title: "Working", faviconStatus: .streaming),
        cellId: "cell:1", dark: false, splitEnabled: true, closeEnabled: true)
      XCTAssertTrue(header.favicon.isStreaming)
      header.update(tab: .init(tabId: 1, title: "Finished", faviconStatus: .done),
        cellId: "cell:1", dark: false, splitEnabled: true, closeEnabled: true)
      XCTAssertFalse(header.favicon.isStreaming)
    }
  }
}
