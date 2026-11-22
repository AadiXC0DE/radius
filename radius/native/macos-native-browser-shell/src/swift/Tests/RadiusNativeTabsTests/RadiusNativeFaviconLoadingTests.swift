import AppKit
import QuartzCore
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeFaviconLoadingTests: XCTestCase {
  func testGeometryContainsSquareIconsWithClearGapAtEverySlotSize() {
    for side: CGFloat in [12, 16, 18, 20, 24, 32] {
      let scale = RadiusNativeFaviconLoadingMotion.loadingScale
      let mask = RadiusNativeFaviconLoadingMotion.maskPath(side: side, diameter: scale)
      let visibleRadius = mask.boundingBox.width * scale / 2
      let innerRingRadius = side/2 - side*2/16
      XCTAssertEqual(scale, 0.625)
      XCTAssertEqual(innerRingRadius-visibleRadius, side/16, accuracy: 0.00001)
      XCTAssertFalse(mask.contains(.zero), "square favicon corners must be clipped")
      let revealed = RadiusNativeFaviconLoadingMotion.maskPath(side: side,
        diameter: RadiusNativeFaviconLoadingMotion.revealedDiameter)
      XCTAssertGreaterThanOrEqual(revealed.boundingBox.width, side*sqrt(2)-0.00001)
    }
  }

  func testSweepHasNoLoopSeamAndNeverLeavesTheRing() {
    let duration = RadiusNativeFaviconLoadingMotion.sweepHalfDuration*8
    let start = RadiusNativeFaviconLoadingMotion.sweepSample(0)
    let end = RadiusNativeFaviconLoadingMotion.sweepSample(duration)
    XCTAssertEqual(end.angle-start.angle, .pi*6, accuracy: 0.0001)
    XCTAssertEqual(start.length, end.length, accuracy: 0.0001)
    var previous = start.angle
    for index in 0...640 {
      let sample = RadiusNativeFaviconLoadingMotion.sweepSample(Double(index)/640*duration)
      XCTAssertGreaterThanOrEqual(sample.length, 5/360.0-0.00001)
      XCTAssertLessThanOrEqual(sample.length, 0.75)
      XCTAssertLessThan(abs(sample.angle-previous), 0.2, "sweep must not jump between phases")
      previous = sample.angle
    }
    let rotation = RadiusNativeFaviconLoadingMotion.rotation(epoch: 123)
    XCTAssertEqual(rotation.duration, 1.568)
    XCTAssertEqual(rotation.beginTime, 123)
    let sweep = RadiusNativeFaviconLoadingMotion.sweep(epoch: 123)
    XCTAssertEqual(sweep.duration, duration)
    XCTAssertEqual(sweep.repeatCount, .infinity)
  }

  func testRevealUsesSharedInteractionTimingAndUnclipsCorners() throws {
    let reveal = RadiusNativeFaviconLoadingMotion.reveal(side: 16, from: 0.625)
    XCTAssertEqual(reveal.transform.duration, RadiusNativeMotionConfiguration.interactionDurationMilliseconds/1_000)
    XCTAssertEqual(reveal.mask.duration, reveal.transform.duration)
    let transforms = try XCTUnwrap(reveal.transform.values as? [NSValue]).map(\.caTransform3DValue)
    let scales = transforms.map(\.m11)
    let masks = try XCTUnwrap(reveal.mask.values as? [CGPath])
    XCTAssertEqual(scales.first, 0.625)
    XCTAssertEqual(scales.last, 1)
    XCTAssertEqual(masks.last!.boundingBox.width, 16*sqrt(2), accuracy: 0.00001)
    for transform in transforms {
      XCTAssertEqual(8*transform.m11+transform.m41, 8, accuracy: 0.00001)
      XCTAssertEqual(8*transform.m22+transform.m42, 8, accuracy: 0.00001)
    }
    for index in 1..<scales.count {
      XCTAssertGreaterThanOrEqual(scales[index], scales[index-1])
      XCTAssertGreaterThanOrEqual(masks[index].boundingBox.width, masks[index-1].boundingBox.width-0.00001)
    }
  }

  func testLoadingLifecycleHidesFallbackAndDoesNotRestartOnMetadataUpdates() async throws {
    try await MainActor.run {
      let icon = RadiusNativeTabFaviconView(frame: CGRect(x: 0,y: 0,width: 16,height: 16))
      icon.image = NSImage(size: CGSize(width: 32,height: 32))
      icon.layout()
      let image = try XCTUnwrap(icon.subviews.first as? NSImageView)
      icon.setLoading(true, hasFavicon: false, dark: false)
      XCTAssertTrue(icon.isLoading)
      XCTAssertTrue(image.isHidden, "never spin around the fallback chip")
      XCTAssertFalse(icon.isAnimating, "detached icons must not consume animation work")
      XCTAssertNil(icon.hitTest(.zero))
      icon.setLoading(true, hasFavicon: true, dark: false)
      XCTAssertFalse(image.isHidden)
      XCTAssertEqual(image.layer!.transform.m11, 0.625)
      let ring = try loadingRing(in: icon)
      XCTAssertEqual(ring.lineWidth, 2)
      XCTAssertEqual(ring.path!.boundingBox.width, 14, accuracy: 0.00001)
      icon.synchronizeAnimation(presented: true)
      let epoch = ring.animation(forKey: RadiusNativeFaviconLoadingMotion.sweepKey)?.beginTime
      for _ in 0..<100 { icon.synchronizeAnimation(presented: true) }
      XCTAssertEqual(ring.animation(forKey: RadiusNativeFaviconLoadingMotion.sweepKey)?.beginTime, epoch)
      icon.synchronizeAnimation(presented: false)
      XCTAssertFalse(icon.isAnimating)
      icon.setLoading(true, hasFavicon: true, dark: true, reducedMotion: true)
      icon.synchronizeAnimation(presented: true)
      XCTAssertFalse(icon.isAnimating)
      XCTAssertFalse(ring.superlayer!.isHidden, "Reduced Motion retains a static ring")
      XCTAssertEqual(ring.strokeColor, NSColor.white.withAlphaComponent(0.65).cgColor)
      icon.setLoading(false, hasFavicon: true, dark: true)
      XCTAssertFalse(icon.isLoading)
      XCTAssertTrue(ring.superlayer!.isHidden)
      XCTAssertEqual(image.layer!.transform.m11, 1)
      XCTAssertNil(image.layer?.animation(forKey: RadiusNativeFaviconLoadingMotion.revealKey))
      // Completion followed immediately by a new navigation cannot leave a
      // full-size image or an old reveal animation inside the loading ring.
      icon.setLoading(true, hasFavicon: true, dark: true)
      XCTAssertEqual(image.layer!.transform.m11, 0.625)
      XCTAssertNil(image.layer?.animation(forKey: RadiusNativeFaviconLoadingMotion.revealKey))
    }
  }

  func testNativeRowsAndSplitHeadersConsumeBrowserLoadingIndependentlyOfChatActivity() async throws {
    try await MainActor.run {
      for pinned in [false,true] { for grouped in [false,true] {
        let item = RadiusTabPresentationItem(id: "tab:1", kind: pinned ? .pinnedTab : .tab,
          tabIds: [1], groupId: grouped ? "group" : nil, title: "Loading", active: true,
          pinned: pinned, collapsed: false, frame: CGRect(x: 0,y: 0,width: 240,height: 34))
        let row = RadiusNativeTabRowView(item: item)
        row.applyPresentation(item: item, tab: .init(tabId: 1,title: "Loading",loading: true), group: nil,
          accentColor: .systemBlue,dark: false,metrics: .radiusDefaults,visualStyle: .radiusDefaults,motion: .radiusDefaults)
        XCTAssertEqual(favicons(in: row).filter(\.isLoading).count, 1)
        row.applyPresentation(item: item, tab: .init(tabId: 1,title: "Done",loading: false), group: nil,
          accentColor: .systemBlue,dark: false,metrics: .radiusDefaults,visualStyle: .radiusDefaults,motion: .radiusDefaults)
        XCTAssertFalse(favicons(in: row).contains(where: \.isLoading))
      }}
      let segments: [RadiusTabSegmentPresentation] = [
        .init(id: "cell:1",tabId: 1,title: "Loading",active: true,loading: true,audible: false,muted: false,favicons: []),
        .init(id: "cell:2",tabId: 2,title: "Done",active: false,loading: false,audible: false,muted: false,favicons: []),
      ]
      let item = RadiusTabPresentationItem(id: "split",kind: .tab,tabIds: [1,2],groupId: nil,
        title: "Split",active: true,pinned: false,collapsed: false,segments: segments,
        frame: CGRect(x: 0,y: 0,width: 280,height: 34))
      let row = RadiusNativeTabRowView(item: item)
      XCTAssertEqual(favicons(in: row).filter(\.isLoading).count, 1)
      let header = RadiusNativeSplitTitleHeader(frame: item.frame)
      header.update(tab: .init(tabId: 1,title: "Loading",loading: true),cellId: "cell:1",
        dark: false,splitEnabled: true,closeEnabled: true)
      XCTAssertTrue(header.favicon.isLoading)
      XCTAssertFalse(header.activityView.isStreaming)
      header.update(tab: .init(tabId: 1,title: "Chat",faviconStatus: .streaming),cellId: "cell:1",
        dark: false,splitEnabled: true,closeEnabled: true)
      XCTAssertFalse(header.favicon.isLoading)
      XCTAssertTrue(header.activityView.isStreaming)
    }
  }

  func testSplitHeaderPageColorsRefreshLoadingRingWithoutChangingActivity() async throws {
    try await MainActor.run {
      let header = RadiusNativeSplitTitleHeader(frame: CGRect(x: 0,y: 0,width: 280,height: 34))
      let tab = RadiusNativeTab(tabId: 1,title: "Loading",loading: true)
      header.update(tab: tab,cellId: "cell:1",dark: false,splitEnabled: true,closeEnabled: true)
      header.layoutSubtreeIfNeeded()
      let icon = header.favicon
      let ring = try loadingRing(in: icon)
      let image = try XCTUnwrap(icon.subviews.first as? NSImageView)
      let lightStroke = NSColor(srgbRed: 34/255,green: 32/255,blue: 26/255,alpha: 0.65).cgColor
      let darkStroke = NSColor.white.withAlphaComponent(0.65).cgColor
      XCTAssertEqual(ring.strokeColor, lightStroke)
      icon.synchronizeAnimation(presented: true)
      let epoch = ring.animation(forKey: RadiusNativeFaviconLoadingMotion.sweepKey)?.beginTime
      for (appearance, expected) in [
        (RadiusNativePaneHeaderAppearance(argb: 0xff000000), darkStroke),
        (RadiusNativePaneHeaderAppearance(argb: 0xffffffff), lightStroke),
        (RadiusNativePaneHeaderAppearance(argb: 0xff000000), darkStroke),
      ] {
        header.setPageAppearance(appearance)
        XCTAssertEqual(ring.strokeColor, expected)
        XCTAssertTrue(icon.isLoading)
        XCTAssertFalse(ring.superlayer!.isHidden)
        XCTAssertTrue(image.isHidden, "appearance must not reveal a missing favicon")
        XCTAssertEqual(image.layer!.transform.m11, 0.625)
        XCTAssertEqual(ring.animation(forKey: RadiusNativeFaviconLoadingMotion.sweepKey)?.beginTime, epoch)
      }
      // A later metadata refresh must retain page-derived contrast, not reset
      // the ring to the application's light appearance.
      header.update(tab: tab,cellId: "cell:1",dark: false,splitEnabled: true,closeEnabled: true)
      XCTAssertEqual(ring.strokeColor, darkStroke)
      header.setPageAppearance(nil)
      XCTAssertEqual(ring.strokeColor, lightStroke)
      header.update(tab: .init(tabId: 1,title: "Complete"),cellId: "cell:1",
        dark: false,splitEnabled: true,closeEnabled: true)
      header.setPageAppearance(.init(argb: 0xff000000))
      XCTAssertFalse(icon.isLoading)
      XCTAssertTrue(ring.superlayer!.isHidden, "appearance must not restart finished activity")
    }
  }

  /// Optional live Core Animation check; windows are created on the leased
  /// display while hidden, never on the user's physical display.
  func testCompositorLoadingAndRevealOnIsolatedDisplay() async throws {
    let env = ProcessInfo.processInfo.environment
    guard let display = env["CODEX_VIRTUAL_DISPLAY_ID"].flatMap(UInt32.init) else {
      throw XCTSkip("requires an isolated virtual-display lease")
    }
    try await MainActor.run {
      let application = NSApplication.shared
      XCTAssertTrue(application.setActivationPolicy(.accessory))
      application.finishLaunching()
      let screen = try XCTUnwrap(NSScreen.screens.first {
        ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display
      })
      guard screen != NSScreen.screens.first else { return XCTFail("must use isolated display") }
      let window = NSWindow(contentRect: CGRect(x: screen.frame.minX+40,y: screen.frame.minY+40,width: 400,height: 200),
        styleMask: [.borderless],backing: .buffered,defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      guard screen.frame.contains(window.frame) else { return XCTFail("window escaped lease") }
      window.backgroundColor = .white
      let icon = RadiusNativeTabFaviconView(frame: CGRect(x: 32,y: 52,width: 96,height: 96))
      let actual = RadiusNativeTabFaviconView(frame: CGRect(x: 200,y: 92,width: 16,height: 16))
      let image = NSImage(size: CGSize(width: 32,height: 32),flipped: false) { rect in
        NSColor.systemPurple.setFill(); rect.fill()
        ("R" as NSString).draw(at: CGPoint(x: 6,y: 2),withAttributes: [.font:NSFont.systemFont(ofSize: 26),.foregroundColor:NSColor.white])
        return true
      }
      for view in [icon,actual] {
        view.image = image
        view.imageScaling = .scaleProportionallyUpOrDown
        window.contentView!.addSubview(view)
        view.setLoading(true,hasFavicon: true,dark: false)
        view.layoutSubtreeIfNeeded()
      }
      window.orderFrontRegardless()
      NSApplication.shared.unhideWithoutActivation()
      func pump(_ seconds: TimeInterval) {
        // swift test has no NSApplication.run() loop. Drain its own events so
        // WindowServer occlusion changes reach AppKit just as they do in Radius.
        let end = Date().addingTimeInterval(seconds)
        repeat {
          while let event = application.nextEvent(matching: .any, until: Date(), inMode: .default, dequeue: true) {
            application.sendEvent(event)
          }
          application.updateWindows()
          RunLoop.current.run(until: min(end,Date().addingTimeInterval(0.005)))
        } while Date() < end
      }
      let deadline = Date().addingTimeInterval(3)
      while !window.occlusionState.contains(.visible), Date() < deadline { pump(0.02) }
      XCTAssertTrue(window.occlusionState.contains(.visible))
      let ring = try loadingRing(in: icon)
      if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
        XCTAssertTrue(icon.isAnimating)
        let epoch = ring.animation(forKey: RadiusNativeFaviconLoadingMotion.sweepKey)?.beginTime
        var lengths: [CGFloat] = []
        for _ in 0..<15 {
          icon.setLoading(true,hasFavicon: true,dark: false)
          pump(0.04)
          lengths.append(ring.presentation()?.strokeEnd ?? 0)
          XCTAssertEqual(ring.animation(forKey: RadiusNativeFaviconLoadingMotion.sweepKey)?.beginTime,epoch)
          XCTAssertEqual(icon.subviews.first!.layer!.presentation()!.transform.m11,0.625,accuracy: 0.00001)
        }
        XCTAssertGreaterThan((lengths.max() ?? 0)-(lengths.min() ?? 0),0.3)
      }
      func capture(_ name: String) throws {
        guard let directory = env["RADIUS_LOADING_FAVICON_CAPTURE_DIR"] else { return }
        try FileManager.default.createDirectory(atPath: directory,withIntermediateDirectories: true)
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        task.arguments = ["-x","-o","-l",String(window.windowNumber),"\(directory)/\(name).png"]
        try task.run(); task.waitUntilExit()
        XCTAssertEqual(task.terminationStatus,0)
      }
      try capture("loading")
      for view in [icon,actual] { view.setLoading(false,hasFavicon: true,dark: false) }
      let imageLayer = try XCTUnwrap(icon.subviews.first?.layer)
      if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
        XCTAssertNotNil(imageLayer.animation(forKey: RadiusNativeFaviconLoadingMotion.revealKey))
      }
      pump(0.15)
      XCTAssertEqual(imageLayer.presentation()?.transform.m11,1)
      XCTAssertFalse(icon.isAnimating)
      try capture("complete")
      icon.setLoading(true,hasFavicon: false,dark: false)
      XCTAssertTrue(icon.subviews.first!.isHidden)
      icon.isHidden = true
      XCTAssertFalse(icon.isAnimating)
      icon.isHidden = false
      pump(0.04)
      icon.setLoading(true,hasFavicon: true,dark: false,reducedMotion: true)
      XCTAssertFalse(icon.isAnimating)
      window.orderOut(nil)
      pump(0.04)
      XCTAssertFalse(icon.isAnimating)
    }
  }

  @MainActor private func loadingRing(in icon: RadiusNativeTabFaviconView) throws -> CAShapeLayer {
    try XCTUnwrap(icon.layer?.sublayers?.flatMap { $0.sublayers ?? [] }.first {
      $0.name == "radius.favicon.loading-ring"
    } as? CAShapeLayer)
  }
  @MainActor private func favicons(in view: NSView) -> [RadiusNativeTabFaviconView] {
    view.subviews.flatMap { child in
      (child as? RadiusNativeTabFaviconView).map { [$0] } ?? favicons(in: child)
    }
  }
}
