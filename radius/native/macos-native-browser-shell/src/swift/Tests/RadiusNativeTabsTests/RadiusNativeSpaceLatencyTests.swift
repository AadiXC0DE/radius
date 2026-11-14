import AppKit
import XCTest
@testable import RadiusNativeTabs

/// Opt-in timings include the synchronous artwork work preceding a frame commit.
/// They are diagnostic measurements, not machine-dependent timing assertions.
@MainActor
final class RadiusNativeSpaceLatencyTests: XCTestCase {
  func testRetainedShellSwipeSampleCosts() throws {
    guard ProcessInfo.processInfo.environment["RADIUS_SPACE_LATENCY_BENCHMARK"] == "1" else {
      throw XCTSkip("Set RADIUS_SPACE_LATENCY_BENCHMARK=1 to measure retained shells")
    }
    _ = NSApplication.shared
    for count in [3, 12] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1500, height: 1000),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      let content = try XCTUnwrap(window.contentView)
      let suite = "SpaceLatency.\(UUID().uuidString)"
      let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      var shells: [RadiusNativeBrowserShellController] = []
      defer {
        shells.reversed().forEach { $0.detach() }
        XCTAssertFalse(window.isVisible)
        window.close(); defaults.removePersistentDomain(forName: suite)
      }
      for index in 0..<count {
        let base = index * 1000
        let state = RadiusNativeBrowserShellState(shellId: "latency-\(index)",
          spaces: (0..<count).map { .init(id: "s\($0)", name: "Space \($0)", color: "#7788aa", active: $0 == index) },
          activeTabId: base + 10, sidebarWidth: 260,
          tabs: (1...100).map { .init(tabId: base + $0, title: "Tab \($0)",
            url: "https://example.test/\($0)", active: $0 == 10, pinned: $0 <= 8) })
        let shell = RadiusNativeBrowserShellController(sourceView: content, state: state,
          intentHandler: { _ in }, sidebarPreferenceStore: .init(defaults: defaults), applicationIsActive: { true })
        shell.debugSetReducedMotion(true)
        XCTAssertTrue(shell.attach()); XCTAssertTrue(shell.setSpacePresented(index == 0))
        shells.append(shell)
      }
      content.layoutSubtreeIfNeeded()
      let host = RadiusNativeSpacePageHost.forWindow(window)
      func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
      let source = try XCTUnwrap(descendants(host.surface).compactMap { $0 as? RadiusNativeSpacePageView }
        .first { $0.acceptsSpaceInput && $0.stationaryElements != nil })
      var times: [Double] = []
      for step in 1...121 {
        let start = CACurrentMediaTime()
        host.trackSwipe(from: source, spaces: shells[0].state.spaces, translation: -CGFloat(step % 120 + 1))
        times.append((CACurrentMediaTime() - start) * 1000)
      }
      let warm = times.dropFirst().sorted()
      print("SPACE_LATENCY shells=\(count) tabs_each=100 cold_ms=\(times[0]) warm_p50_ms=\(warm[60]) warm_p95_ms=\(warm[114])")
      host.cancelSwipe(from: source, animated: false)
    }
  }

  func testBackdropColdAndWarmFrameCosts() async throws {
    guard ProcessInfo.processInfo.environment["RADIUS_SPACE_LATENCY_BENCHMARK"] == "1" else {
      throw XCTSkip("Set RADIUS_SPACE_LATENCY_BENCHMARK=1 to measure swipe artwork")
    }
    _ = NSApplication.shared
    for size in [CGSize(width: 1000, height: 700), CGSize(width: 1500, height: 1000)] {
      for grain in [0.0, 0.65] {
        let view = RadiusNativeSpaceBackdropPresentationView(frame: CGRect(origin: .zero, size: size))
        func appearance(_ hex: String) -> RadiusNativeSpaceBackdropAppearance {
          .init(theme: .init(accentColor: .rgb255(100, 120, 200)),
            look: .init(appearance: "inherit", colors: [
              .init(hex: hex, x: 0.2, y: 0.2), .init(hex: "#7733DD", x: 0.8, y: 0.9)],
              glass: true, transparency: 0, grain: grain, shiftWithTabs: false,
              takeSiteColor: false, drawings: "none"), dark: false)
        }
        let a = appearance("#FF4422"), b = appearance("#0055FF")
        var times: [Double] = []
        for step in 1...61 {
          let start = CACurrentMediaTime()
          let weight = CGFloat(step % 60 + 1) / 62
          view.samples = [.init(appearance: a, weight: 1-weight), .init(appearance: b, weight: weight)]
          view.updateLayer()
          times.append((CACurrentMediaTime() - start) * 1000)
          if step == 1 {
            XCTAssertEqual(view.synchronousRasterizationCount, 0)
            for _ in 0..<1000 {
              if view.isReady { break }
              try await Task.sleep(for: .milliseconds(5))
            }
            XCTAssertTrue(view.isReady)
          }
        }
        let warm = times.dropFirst().sorted()
        print("SPACE_LATENCY size=\(size) grain=\(grain) cold_ms=\(times[0]) warm_p50_ms=\(warm[30]) warm_p95_ms=\(warm[57]) rasterizations=\(view.rasterizationCount)")
        XCTAssertEqual(view.rasterizationCount, 2)
      }
    }
  }
}
