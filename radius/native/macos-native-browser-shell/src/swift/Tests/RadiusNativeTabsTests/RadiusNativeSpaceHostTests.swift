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

  func testFingerTrackingReversalCancellationAndSelectionKeepOneContinuousStrip() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 260, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let home = try XCTUnwrap(window.contentView)
    var now = 0.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let host = RadiusNativeSpacePageHost(clock: clock)
    let pages = (0..<3).map { _ in RadiusNativeSpacePageView(frame: home.bounds) }
    let ids = ["left", "middle", "right"]
    let spaces = ids.map { RadiusNativeSpace(id: $0, name: $0, color: "#7788aa", active: $0 == "middle") }
    let footers = pages.indices.map { index in
      let footer = RadiusNativeSpacesView(frame: .init(x: 0, y: 0, width: 100, height: 32))
      footer.update(spaces: spaces.map {
        .init(id: $0.id, name: $0.name, color: $0.color, active: $0.id == ids[index])
      }, dark: false)
      home.addSubview(footer); footer.layoutSubtreeIfNeeded()
      return footer
    }
    let dots = footers.map { ($0.accessibilityChildren() ?? []).compactMap { $0 as? RadiusNativeSpaceButton } }
    func widths(_ index: Int) -> [CGFloat] { dots[index].map { $0.dot.frame.width } }
    defer { pages.forEach { host.unregister($0) }; window.close() }
    for i in pages.indices {
      home.addSubview(pages[i])
      host.register(pages[i], in: home, presented: i == 1, spacesView: footers[i])
      host.update(pages[i], eligible: true, spaceId: ids[i])
    }
    let parents = pages.map(\.superview)
    for translation: CGFloat in [-20, -90, -30, 25, 0] {
      host.trackSwipe(from: pages[1], spaces: spaces, translation: translation)
      XCTAssertEqual(host.position, -translation / 260, accuracy: 0.001)
      XCTAssertEqual(host.surface.track.layer?.sublayerTransform.m41 ?? 0, translation, accuracy: 0.001)
      XCTAssertTrue(host.isInteracting)
      XCTAssertFalse(host.isAnimating, "Finger tracking has no animation clock or input delay")
      XCTAssertFalse(host.surface.acceptsPageInput)
      XCTAssertTrue(pages.allSatisfy { !$0.isHidden && $0.isAccessibilityHidden() })
      XCTAssertEqual(pages.map(\.superview), parents)
      let fraction = abs(translation) / 260
      let destination = translation > 0 ? 0 : 2
      XCTAssertEqual(widths(1)[1], 8 - 2 * fraction, accuracy: 0.001)
      XCTAssertEqual(widths(1)[destination], 6 + 2 * fraction, accuracy: 0.001)
      XCTAssertEqual(widths(0), widths(1), "Retained footers must agree before presentation handoff")
      XCTAssertEqual(widths(2), widths(1))
      XCTAssertTrue(dots[1][1].isAccessibilitySelected(), "A peek cannot commit selection")
      XCTAssertTrue(dots.flatMap { $0 }.allSatisfy { ($0.dot.animationKeys() ?? []).isEmpty },
        "Dot presentation must not acquire a second animation clock")
    }
    host.trackSwipe(from: pages[1], spaces: spaces, translation: -60)
    let heldWidths = widths(1)
    now += 1; clock.advance()
    XCTAssertEqual(widths(1), heldWidths, "Pausing fingers keeps the exact intermediate sizes")
    host.cancelSwipe(from: pages[1], animated: true)
    XCTAssertTrue(host.isAnimating)
    now += 0.02; clock.advance()
    let interruptedPosition = host.position
    let interruptedWidths = widths(1)
    host.trackSwipe(from: pages[1], spaces: spaces, translation: 0)
    XCTAssertEqual(host.position, interruptedPosition, "A new swipe takes over the live settling position")
    XCTAssertEqual(widths(1), interruptedWidths)
    host.cancelSwipe(from: pages[1], animated: true)
    now += 0.1; clock.advance()
    XCTAssertEqual(host.position, 0)
    XCTAssertTrue(host.surface.acceptsPageInput)
    XCTAssertFalse(pages[1].isHidden)
    XCTAssertTrue(pages[0].isHidden && pages[2].isHidden)
    XCTAssertEqual(widths(1), [6, 8, 6])

    host.trackSwipe(from: pages[1], spaces: spaces, translation: -80)
    let releasePosition = host.position
    let releaseWidths = widths(1)
    XCTAssertTrue(host.select(pages[2], direction: 1, animated: true))
    XCTAssertEqual(host.position, releasePosition, "Selection continues at the finger's release position")
    XCTAssertEqual(widths(2), releaseWidths, "Incoming footer must not jump to fully selected on release")
    now += 0.02; clock.advance()
    XCTAssertGreaterThan(widths(2)[2], releaseWidths[2])
    XCTAssertLessThan(widths(2)[2], 8)
    now += 0.1; clock.advance()
    XCTAssertEqual(host.position, 1)
    XCTAssertFalse(pages[2].isHidden)
    XCTAssertTrue(pages[0].isHidden && pages[1].isHidden)
    XCTAssertEqual(widths(2), [6, 6, 8])
    host.trackSwipe(from: pages[2], spaces: spaces, translation: -80)
    XCTAssertEqual(host.position, 0, "Last space cannot reveal an empty slot")
    host.trackSwipe(from: pages[2], spaces: spaces, translation: 80)
    XCTAssertEqual(host.position, -80 / 260, accuracy: 0.001)
    XCTAssertEqual(widths(2)[1], 6 + 2 * 80 / 260, accuracy: 0.001)
    host.cancelSwipe(from: pages[2], animated: false)
    XCTAssertFalse(host.isInteracting)
    XCTAssertFalse(host.isAnimating, "Reduced Motion cancels without delayed cleanup")
    XCTAssertTrue(host.surface.acceptsPageInput)
    XCTAssertEqual(widths(2), [6, 6, 8])
    XCTAssertFalse(window.isVisible)
  }

  func testCreationEdgeResistsTracksReversesAndCommitsWithoutMovingSavedSelection() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 260, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let home = try XCTUnwrap(window.contentView)
    var now = 0.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let host = RadiusNativeSpacePageHost(clock: clock)
    let left = RadiusNativeSpacePageView(frame: home.bounds)
    let last = RadiusNativeSpacePageView(frame: home.bounds)
    let draft = RadiusNativeSpacePageView(frame: home.bounds)
    var headerX: CGFloat = 0
    last.onCreationTranslation = { headerX = $0 }
    let spaces = ["left", "last"].map {
      RadiusNativeSpace(id: $0, name: $0, color: "#7788aa", active: $0 == "last")
    }
    let footer = RadiusNativeSpacesView(frame: .init(x: 0, y: 0, width: 100, height: 32))
    footer.update(spaces: spaces, dark: false)
    home.addSubview(footer); footer.layoutSubtreeIfNeeded()
    let dots = (footer.accessibilityChildren() ?? []).compactMap { $0 as? RadiusNativeSpaceButton }
    for page in [left, last, draft] {
      home.addSubview(page)
      host.register(page, in: home, presented: page === last, spacesView: page === last ? footer : nil)
    }
    host.update(left, eligible: true, spaceId: "left")
    host.update(last, eligible: true, spaceId: "last")
    host.configureCreationEdge(dark: false, accent: .systemBlue)
    defer { [left, last, draft].forEach { host.unregister($0) }; window.close() }

    let excess = host.trackSwipe(from: last, spaces: spaces, translation: -164.516129,
      allowsSpaceCreation: true)
    XCTAssertEqual(excess, 22.5, accuracy: 0.00001)
    XCTAssertEqual(host.position * 260, excess, accuracy: 0.00001)
    XCTAssertEqual(headerX, -excess, accuracy: 0.00001, "Search header follows the elastic page exactly")
    XCTAssertFalse(host.creationEdge.isHidden)
    XCTAssertNil(host.creationEdge.hitTest(.init(x: 20, y: 20)), "The cue cannot intercept controls")
    XCTAssertTrue(draft.isHidden, "Dragging reveals an affordance without opening the draft")
    XCTAssertTrue(dots[1].isAccessibilitySelected())
    XCTAssertEqual(dots.map { $0.dot.frame.width }, [6, 8], "Overdrag keeps the saved selection dot whole")
    let heldPosition = host.position
    now += 3; clock.advance()
    XCTAssertEqual(host.position, heldPosition, "A held overdrag has no animation or autonomous commit")
    XCTAssertTrue(host.isInteracting)
    XCTAssertFalse(host.isAnimating)
    XCTAssertTrue(draft.isHidden)

    XCTAssertEqual(host.trackSwipe(from: last, spaces: spaces, translation: 0, allowsSpaceCreation: true), 0)
    XCTAssertEqual(host.position, 0)
    XCTAssertTrue(host.creationEdge.isHidden)
    host.trackSwipe(from: last, spaces: spaces, translation: 60, allowsSpaceCreation: true)
    XCTAssertEqual(host.position, -60 / 260, accuracy: 0.00001, "Reversal can continue to the previous saved Space")
    XCTAssertTrue(host.creationEdge.isHidden)
    host.cancelSwipe(from: last, animated: false)
    XCTAssertEqual(host.position, 0)
    XCTAssertTrue(host.creationEdge.isHidden)
    XCTAssertTrue(draft.isHidden)

    host.trackSwipe(from: last, spaces: spaces, translation: -180, allowsSpaceCreation: true)
    host.cancelSwipe(from: last, animated: true)
    now += 0.02; clock.advance()
    let settlingPosition = host.position
    host.trackSwipe(from: last, spaces: spaces, translation: 0, allowsSpaceCreation: true)
    XCTAssertEqual(host.position, settlingPosition, accuracy: 0.00001,
      "A new gesture adopts elastic settling without applying resistance twice")
    host.cancelSwipe(from: last, animated: false)

    host.trackSwipe(from: last, spaces: spaces, translation: -180, allowsSpaceCreation: true)
    let releasePosition = host.position
    var arrived = false
    XCTAssertTrue(host.select(draft, direction: 1, animated: true, targetSlot: 1, motion: .creation,
      onFinish: { arrived = true }))
    XCTAssertEqual(host.position, releasePosition, "The draft continues from the visible release position")
    XCTAssertFalse(host.creationEdge.isHidden, "The released cue must not disappear on the first frame")
    now += 0.08; clock.advance()
    XCTAssertTrue(host.isAnimating, "Full-page creation has a longer settling tail than short feedback")
    XCTAssertFalse(arrived, "Focus/completion waits until the page lands")
    XCTAssertGreaterThan(host.position, releasePosition)
    XCTAssertLessThan(host.position, 1)
    XCTAssertEqual(headerX, -host.position * 260, accuracy: 0.00001, "Header and page share the release clock")
    XCTAssertGreaterThan(host.creationEdge.alphaValue, 0)
    XCTAssertLessThan(host.creationEdge.alphaValue, 1)
    now += 0.2; clock.advance()
    XCTAssertTrue(arrived)
    XCTAssertEqual(host.position, 1, "The draft occupies the immediately adjacent slot")
    XCTAssertFalse(draft.isHidden)
    XCTAssertTrue(last.isHidden)
    XCTAssertTrue(host.creationEdge.isHidden)
    XCTAssertFalse(host.isAnimating)
    XCTAssertTrue(host.select(last, direction: -1, animated: true, motion: .creation))
    now += 0.04; clock.advance()
    let reversingPosition = host.position
    XCTAssertTrue(host.select(draft, direction: 1, animated: true, motion: .creation))
    XCTAssertEqual(host.position, reversingPosition, "Reopening interrupts dismissal without a jump")
    now += 0.3; clock.advance()
    var immediate = false
    XCTAssertTrue(host.select(last, direction: -1, animated: false, motion: .creation,
      onFinish: { immediate = true }))
    XCTAssertTrue(immediate, "Reduced Motion completes and focuses immediately")
    XCTAssertEqual(headerX, 0, "Restored search header has no lingering transform")
    XCTAssertFalse(host.isAnimating)
    XCTAssertFalse(window.isVisible)
  }

  func testColdNeighbourKeepsSourceVisibleUntilRealPageArrives() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 260, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let home = try XCTUnwrap(window.contentView)
    var now = 0.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let host = RadiusNativeSpacePageHost(clock: clock)
    let a = RadiusNativeSpacePageView(frame: home.bounds), b = RadiusNativeSpacePageView(frame: home.bounds)
    let spaces = ["a", "b"].map { RadiusNativeSpace(id: $0, name: $0, color: "#7788aa", active: $0 == "a") }
    home.addSubview(a)
    host.register(a, in: home, presented: true); host.update(a, eligible: true, spaceId: "a")
    defer { host.unregister(a); host.unregister(b); window.close() }
    host.trackSwipe(from: a, spaces: spaces, translation: -78)
    XCTAssertEqual(host.position, 0, "Keep actual tabs visible while the neighbour is unavailable")
    XCTAssertEqual(host.swipeTranslation, -78)
    XCTAssertEqual(host.surface.track.subviews.count, 1, "Do not construct a placeholder page")
    XCTAssertTrue(host.isInteracting); XCTAssertFalse(host.isAnimating)
    now += 3; clock.advance()
    XCTAssertEqual(host.position, 0, "Pausing must keep the source visible")
    host.trackSwipe(from: a, spaces: spaces, translation: -160)
    XCTAssertEqual(host.position, 0)
    XCTAssertEqual(RadiusNativeSpaceSwipe.destination(translation: try XCTUnwrap(host.swipeTranslation),
      width: 260, spaces: spaces), "b", "A cold neighbour must still be selectable on release")
    host.trackSwipe(from: a, spaces: spaces, translation: -78)
    home.addSubview(b)
    host.register(b, in: home, presented: false); host.update(b, eligible: true, spaceId: "b")
    XCTAssertFalse(b.isHidden)
    XCTAssertEqual(host.position, 0.3, accuracy: 0.001, "Newly ready page fills the current presentation slot")
    XCTAssertTrue(b.isAccessibilityHidden(), "Preview does not activate its controls")
    host.trackSwipe(from: a, spaces: spaces, translation: -40)
    XCTAssertEqual(host.position, 40 / 260, accuracy: 0.001)
    host.unregister(b)
    XCTAssertEqual(host.position, 0, "A disappearing neighbour reveals the source, never empty space")
    XCTAssertEqual(host.swipeTranslation, -40)
    host.trackSwipe(from: a, spaces: spaces, translation: 0)
    XCTAssertEqual(host.swipeTranslation, 0)
    host.cancelSwipe(from: a, animated: false)
    XCTAssertNil(host.swipeTranslation)
    home.addSubview(b)
    host.register(b, in: home, presented: false)
    XCTAssertTrue(b.isHidden); XCTAssertFalse(a.isHidden)
    XCTAssertEqual(host.surface.accessibilityChildren()?.count, 1)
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
