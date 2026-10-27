import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSpaceHostTests: XCTestCase {
  @MainActor private final class Fixture {
    let window: NSWindow
    var shells: [RadiusNativeBrowserShellController] = []
    var roots: [NSView] = []
    var states: [RadiusNativeBrowserShellState] = []
    var intents: [[String: Any]] = []
    let suite = "NativeSpaceHost.\(UUID().uuidString)"
    let defaults: UserDefaults

    init() throws {
      _ = NSApplication.shared
      defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      let container = try XCTUnwrap(window.contentView)
      for index in 0..<3 {
        let state = RadiusNativeBrowserShellState(revision: 1, nativeRevision: 1,
          nativeLayoutRevision: 1, shellId: "space-\(index)",
          spaces: (0..<3).map { .init(id: "p\($0)", name: "Profile \($0)", color: "#7788aa", active: $0 == index) },
          activeTabId: index + 1, sidebarWidth: 260,
          tabs: [.init(tabId: index + 1, title: "Space \(index) tab", url: "about:blank", active: true)])
        states.append(state)
        let controller = RadiusNativeBrowserShellController(sourceView: container, state: state,
          intentDelivery: .legacyJSON { [weak self] in self?.intents.append($0) },
          sidebarPreferenceStore: .init(defaults: defaults))
        controller.debugSetReducedMotion(true)
        XCTAssertTrue(controller.attach())
        shells.append(controller)
        roots.append(try XCTUnwrap(container.subviews.last {
          $0.accessibilityIdentifier() == "radius.native-shell.root"
        }))
        XCTAssertTrue(controller.setSpacePresented(index == 0))
      }
      intents = []
    }

    func close() {
      shells.reversed().forEach { $0.detach() }
      XCTAssertFalse(window.isVisible)
      window.close()
      defaults.removePersistentDomain(forName: suite)
    }
  }

  func testRetainedShellsShareOneWindowAndOnlySelectionIsInteractive() throws {
    let f = try Fixture(); defer { f.close() }
    let content = f.window.contentView
    let frames = f.roots.map(\.frame)
    var source = 0
    for selected in [1, 2, 0, 2, 1, 0] {
      XCTAssertTrue(f.shells[selected].presentSpace(from: f.shells[source], direction: selected < source ? -1 : 1))
      for index in 0..<3 {
        XCTAssertEqual(f.shells[index].isSpacePresented, index == selected)
        XCTAssertEqual(f.roots[index].isHidden, index != selected)
        XCTAssertEqual(f.roots[index].isAccessibilityHidden(), index != selected)
        XCTAssertTrue(f.roots[index].window === f.window)
        f.shells[index].update(state: f.states[index], animated: false)
        XCTAssertEqual(f.roots[index].isHidden, index != selected, "Background projection cannot reveal a hidden profile")
      }
      XCTAssertTrue(f.window.contentView === content)
      XCTAssertEqual(f.roots.map(\.frame), frames)
      XCTAssertFalse(f.window.isVisible, "Tests never order a window on the desktop")
      source = selected
    }
  }

  func testStaleSourceAndForeignWindowCannotReplaceThePresentedSpace() throws {
    let a = try Fixture(), b = try Fixture(); defer { a.close(); b.close() }
    XCTAssertFalse(a.shells[1].presentSpace(from: b.shells[0], direction: 1))
    XCTAssertTrue(a.shells[1].presentSpace(from: a.shells[0], direction: 1))
    XCTAssertFalse(a.shells[2].presentSpace(from: a.shells[0], direction: 1))
    XCTAssertTrue(a.shells[1].isSpacePresented)
    XCTAssertFalse(a.shells[2].isSpacePresented)
  }

  func testRetainedChromeCanReturnToItsOwnWindowWithoutReplacingItsController() throws {
    let f = try Fixture(), home = try Fixture(); defer { f.close(); home.close() }
    let shell = f.shells[1]
    let root = f.roots[1]
    let container = try XCTUnwrap(home.window.contentView)
    XCTAssertTrue(shell.rehost(to: container))
    XCTAssertTrue(root.window === home.window)
    XCTAssertTrue(shell.isSpacePresented)
    shell.update(state: f.states[1], animated: false)
    XCTAssertFalse(root.isHidden)
    XCTAssertTrue(shell.requestSidebarToggleFromShortcut())
    XCTAssertFalse(f.intents.isEmpty)
    XCTAssertTrue(shell.rehost(to: try XCTUnwrap(f.window.contentView)))
    XCTAssertTrue(root.window === f.window)
    XCTAssertFalse(f.window.isVisible)
    XCTAssertFalse(home.window.isVisible)
  }

  func testRehostRejectsUnattachedViewWithoutDetachingExistingChrome() throws {
    let f = try Fixture(); defer { f.close() }
    XCTAssertFalse(f.shells[0].rehost(to: NSView(frame: .zero)))
    XCTAssertTrue(f.roots[0].window === f.window)
    XCTAssertTrue(f.shells[0].isSpacePresented)
  }

  func testInactiveShellRejectsShortcutsAndDoesNotEmitCommands() throws {
    let f = try Fixture(); defer { f.close() }
    for shell in f.shells.dropFirst() {
      XCTAssertFalse(shell.openTabSearchFromShortcut(allowCollapsedSidebarReveal: true))
      XCTAssertFalse(shell.requestSplitMenuFromShortcut())
      XCTAssertFalse(shell.requestSidebarToggleFromShortcut())
      XCTAssertEqual(shell.debugPendingCommandCount, 0)
    }
    XCTAssertTrue(f.intents.isEmpty)
    XCTAssertTrue(f.shells[1].presentSpace(from: f.shells[0], direction: 1))
    XCTAssertFalse(f.shells[0].requestSidebarToggleFromShortcut())
    XCTAssertTrue(f.shells[1].requestSidebarToggleFromShortcut())
    XCTAssertFalse(f.intents.isEmpty)
  }

  func testRetainedPagesRemainBelowTheSelectedNativeOverlayAndExposeOnlySelectedAX() throws {
    let f = try Fixture(); defer { f.close() }
    let container = try XCTUnwrap(f.window.contentView)
    let pageHost = try XCTUnwrap(container.subviews.first { $0.identifier?.rawValue == "radius.space.page-host" })
    let overlays = try f.states.map { state in
      try XCTUnwrap(container.subviews.first { $0.identifier?.rawValue == "radius.space.overlays.\(state.shellId)" })
    }
    for overlay in overlays {
      XCTAssertGreaterThan(overlay.layer?.zPosition ?? 0, pageHost.layer?.zPosition ?? 0)
      XCTAssertTrue(overlay.subviews.contains { $0 is RadiusNativeOmniboxEditorView })
      XCTAssertEqual(overlay.frame, container.bounds)
      XCTAssertTrue((f.window.accessibilityChildren() ?? []).contains { ($0 as AnyObject) === overlay })
    }
    var previous = 0
    for selected in [1, 2, 0] {
      XCTAssertTrue(f.shells[selected].presentSpace(from: f.shells[previous], direction: 1))
      XCTAssertEqual(pageHost.accessibilityChildren()?.count, 1)
      for index in 0..<3 {
        XCTAssertEqual(overlays[index].isHidden, index != selected)
        XCTAssertEqual(overlays[index].isAccessibilityHidden(), index != selected)
      }
      previous = selected
    }
  }

  func testPersistentPagesNeverLeaveTheirContainerDuringMotionOrReversal() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 260, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let container = try XCTUnwrap(window.contentView)
    var now = 0.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let host = RadiusNativeSpacePageHost(clock: clock)
    let homes = (0..<3).map { _ in NSView(frame: container.bounds) }
    let pages = homes.map { home -> RadiusNativeSpacePageView in
      container.addSubview(home)
      let page = RadiusNativeSpacePageView(frame: home.bounds)
      home.addSubview(page)
      for i in 0..<200 {
        let row = NSTextField(labelWithString: "Retained \(i)")
        row.frame = .init(x: 8, y: 88 + i * 36, width: 220, height: 32)
        page.addSubview(row)
      }
      return page
    }
    defer { pages.forEach { host.unregister($0) }; window.close() }
    for i in 0..<3 { host.register(pages[i], in: homes[i], presented: i == 0) }
    XCTAssertFalse(pages[0].isHidden, "Registering a new background profile cannot blank the current page")
    XCTAssertTrue(pages[1].isHidden && pages[2].isHidden)
    let parents = pages.map(\.superview), children = pages.map(\.subviews)
    var finishes = 0
    XCTAssertTrue(host.select(pages[1], direction: 1, animated: true, onFinish: { finishes += 1 }))
    XCTAssertFalse(host.surface.acceptsPageInput)
    now = 0.02; clock.advance()
    let position = host.position
    XCTAssertEqual(position, 0.578125, accuracy: 0.0001)
    XCTAssertEqual(host.surface.track.frame.origin, .zero, "Display ticks must not mutate the AppKit view tree")
    XCTAssertEqual(host.surface.track.layer?.sublayerTransform.m41 ?? 0, -position * host.surface.bounds.width, accuracy: 0.001)
    XCTAssertTrue(host.select(pages[0], direction: -1, animated: true, onFinish: { finishes += 1 }))
    XCTAssertEqual(host.position, position, "Reversal starts at the current live position")
    now = 0.04; clock.advance()
    XCTAssertLessThan(host.position, position)
    XCTAssertTrue(host.select(pages[2], direction: 1, animated: true, onFinish: { finishes += 1 }))
    now = 0.12; clock.advance()
    host.settle()
    XCTAssertFalse(host.isAnimating)
    XCTAssertEqual(host.surface.track.layer?.sublayerTransform.m41, 0)
    XCTAssertEqual(host.surface.track.frame.minX, -host.position * host.surface.bounds.width)
    XCTAssertTrue(host.surface.acceptsPageInput)
    XCTAssertEqual(finishes, 3)
    for i in 0..<3 {
      XCTAssertTrue(pages[i].superview === parents[i])
      XCTAssertEqual(pages[i].subviews, children[i])
      XCTAssertTrue(pages[i].window === window)
      XCTAssertEqual(pages[i].isHidden, i != 2)
      XCTAssertEqual(pages[i].isAccessibilityHidden(), i != 2)
    }
    XCTAssertEqual(clock.activeCount, 0)
    XCTAssertFalse(window.isVisible)
    XCTAssertTrue(host.select(pages[1], direction: -1, animated: true))
    homes[1].setFrameSize(.init(width: 300, height: 600))
    host.update(pages[1], eligible: true)
    XCTAssertFalse(host.isAnimating, "Resize settles immediately without reparenting")
    XCTAssertEqual(host.surface.frame.width, 300)
    XCTAssertTrue(pages[1].superview === parents[1])
    XCTAssertTrue(host.select(pages[0], direction: -1, animated: false))
    XCTAssertFalse(host.isAnimating, "Reduced Motion has no delayed cleanup")
    host.update(pages[0], eligible: false)
    XCTAssertTrue(host.surface.isHidden)
    host.update(pages[0], eligible: true)
    XCTAssertFalse(host.surface.isHidden)
  }

  func testSameWindowPagerDoesNotWalkOrParkOffscreenRows() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 260, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let container = try XCTUnwrap(window.contentView)
    let a = NSView(frame: container.bounds), b = NSView(frame: container.bounds)
    container.addSubview(a); container.addSubview(b)
    let pa = RadiusNativeSpacePageView(frame: a.bounds), pb = RadiusNativeSpacePageView(frame: b.bounds)
    a.addSubview(pa); b.addSubview(pb)
    let rows = (0..<200).map { i -> NSView in
      let row = NSTextField(labelWithString: "Retained row \(i)")
      row.frame = .init(x: 8, y: 88 + i * 36, width: 220, height: 32)
      pa.addSubview(row); return row
    }
    let clock = RadiusRowAnimationClock(automaticallyDriven: false)
    let transition = RadiusNativeSpaceTransition(clock: clock, isPresented: { _ in false })
    defer { transition.cancel(); window.close() }
    XCTAssertTrue(transition.start(in: b, outgoing: pa, incoming: pb, direction: 1, reducedMotion: false))
    XCTAssertEqual(transition.parkedViewCount, 0)
    XCTAssertTrue(rows.allSatisfy { $0.superview === pa && $0.window === window })
    transition.cancel()
    XCTAssertTrue(pa.superview === a && pb.superview === b)
    XCTAssertEqual(pa.subviews, rows)
  }

  func testWindowHitTestingReachesOnlyThePresentedPageAfterEitherSlideDirection() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 500, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let container = try XCTUnwrap(window.contentView)
    let home = NSView(frame: .init(x: 30, y: 20, width: 260, height: 650))
    container.addSubview(home)
    let pages = (0..<2).map { _ in RadiusNativeSpacePageView(frame: home.bounds) }
    let buttons = pages.map { page -> NSButton in
      let button = NSButton(title: "Interactive page", target: nil, action: nil)
      button.frame = .init(x: 12, y: 150, width: 160, height: 32)
      page.addSubview(button)
      home.addSubview(page)
      return button
    }
    var now = 0.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let host = RadiusNativeSpacePageHost(clock: clock)
    defer { pages.forEach { host.unregister($0) }; window.close() }
    for index in pages.indices { host.register(pages[index], in: home, presented: index == 0) }
    for (index, direction, animated) in [(1, 1, true), (0, -1, true), (1, -1, true), (0, 1, false)] {
      XCTAssertTrue(host.select(pages[index], direction: direction, animated: animated))
      if animated {
        XCTAssertNil(host.surface.hitTest(.init(x: host.surface.frame.midX, y: host.surface.frame.midY)),
          "Moving pages cannot receive input")
        now += 0.1; clock.advance()
      }
      let button = buttons[index]
      XCTAssertTrue(button.visibleRect.contains(button.bounds),
        "Settled controls must remain visible to AppKit tracking areas, not only custom hit testing")
      let point = button.convert(.init(x: button.bounds.midX, y: button.bounds.midY), to: container)
      XCTAssertTrue(container.hitTest(point) === button,
        "The visible control must remain clickable after moving to signed slot \(host.position)")
      XCTAssertEqual(host.surface.accessibilityChildren()?.count, 1)
      for local in [CGPoint(x: -1, y: 100), CGPoint(x: 100, y: -1),
        CGPoint(x: host.surface.bounds.maxX + 1, y: 100), CGPoint(x: 100, y: host.surface.bounds.maxY + 1)] {
        XCTAssertNil(host.surface.hitTest(host.surface.convert(local, to: container)), "Keep the fixed viewport's input clip")
      }
      host.update(pages[index], eligible: false)
      XCTAssertFalse(container.hitTest(point) === button, "Hidden/fullscreen pages must not receive input")
      host.update(pages[index], eligible: true)
    }
    XCTAssertFalse(window.isVisible)
  }
}
