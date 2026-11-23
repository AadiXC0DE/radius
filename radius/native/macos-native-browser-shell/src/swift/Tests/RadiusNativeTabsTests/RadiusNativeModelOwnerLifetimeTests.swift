import AppKit
import CElectronNativeBrowser
import XCTest
@testable import RadiusNativeTabs

// AppKit lifecycle tests, not Electron/compositor integration tests. A narrow
// capability-only ABI fixture allows the production controller to create its
// presenter. It never supplies a native model, viewport, transaction or lease.
// Production attach/press/event-monitor/cancel/rehost/ARC paths are unmodified.
private enum ModelOwnerCapabilityFixture {
  static var enabled = false
  static var unexpectedNativeCalls = 0
  static let table: UnsafeMutablePointer<ElectronNativeBrowserAPIv1> = {
    let pointer = UnsafeMutablePointer<ElectronNativeBrowserAPIv1>.allocate(capacity: 1)
    var api = ElectronNativeBrowserAPIv1()
    api.abi_version = UInt32(ELECTRON_NATIVE_BROWSER_ABI_V1)
    api.struct_size = UInt32(MemoryLayout<ElectronNativeBrowserAPIv1>.size)
    api.capabilities = UInt64(ELECTRON_NATIVE_BROWSER_CAP_PANE_DRAG_CHROME)
    api.move_pane = { _, _, _ in
      ModelOwnerCapabilityFixture.unexpectedNativeCalls += 1
      return UInt32(ELECTRON_NATIVE_BROWSER_UNAVAILABLE)
    }
    api.present_pane_drag = { _, _ in
      ModelOwnerCapabilityFixture.unexpectedNativeCalls += 1
      return UInt32(ELECTRON_NATIVE_BROWSER_UNAVAILABLE)
    }
    pointer.initialize(to: api)
    return pointer
  }()
}

// Test-bundle symbol only. Disabled outside the synchronous fixture scope so
// other standalone Swift tests continue to observe unavailable Electron APIs.
@_cdecl("ElectronNativeBrowserBridgeGetAPI")
public func modelOwnerLifetimeGetAPI(
  _ version: UInt32, _ minimumSize: UInt32
) -> UnsafePointer<ElectronNativeBrowserAPIv1>? {
  guard ModelOwnerCapabilityFixture.enabled,
    version == UInt32(ELECTRON_NATIVE_BROWSER_ABI_V1),
    minimumSize <= MemoryLayout<ElectronNativeBrowserAPIv1>.size else { return nil }
  return UnsafePointer(ModelOwnerCapabilityFixture.table)
}

@MainActor
final class RadiusNativeModelOwnerLifetimeTests: XCTestCase {
  private final class TrackingWindow: NSWindow {
    var receivedMouseEvents = 0
    override func sendEvent(_ event: NSEvent) {
      if event.type == .leftMouseDragged || event.type == .leftMouseUp {
        receivedMouseEvents += 1
      }
      super.sendEvent(event)
    }
  }

  private final class MemoryDefaults: UserDefaults {
    private var values: [String: Any] = [:]
    override func object(forKey key: String) -> Any? { values[key] }
    override func set(_ value: Any?, forKey key: String) { values[key] = value }
    override func integer(forKey key: String) -> Int { values[key] as? Int ?? 0 }
    override func double(forKey key: String) -> Double { values[key] as? Double ?? 0 }
    override func stringArray(forKey key: String) -> [String]? { values[key] as? [String] }
  }

  private func fixture(_ body: () throws -> Void) throws {
    XCTAssertFalse(ModelOwnerCapabilityFixture.enabled)
    ModelOwnerCapabilityFixture.enabled = true
    ModelOwnerCapabilityFixture.unexpectedNativeCalls = 0
    defer {
      ModelOwnerCapabilityFixture.enabled = false
      XCTAssertEqual(ModelOwnerCapabilityFixture.unexpectedNativeCalls, 0,
        "These pre-acquisition tests cannot claim native model/viewport behavior")
    }
    XCTAssertTrue(RadiusNativePaneDragPresenter.enabled,
      "A disabled capability must not produce vacuous foreign-event passes")
    try body()
  }

  private func window() -> TrackingWindow {
    let result = TrackingWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    result.isReleasedWhenClosed = false
    return result // Never order, activate, make key, or paint a window.
  }

  private func controller(physical: NSWindow, logical: NSWindow) throws
    -> RadiusNativeBrowserShellController {
    let result = RadiusNativeBrowserShellController(
      sourceView: try XCTUnwrap(physical.contentView),
      modelSourceView: try XCTUnwrap(logical.contentView),
      state: .init(shellId: "model-owner-lifetime"),
      intentHandler: { _ in },
      sidebarPreferenceStore: .init(defaults: MemoryDefaults()),
      applicationIsActive: { false })
    result.debugSetReducedMotion(true)
    XCTAssertTrue(result.attach())
    return result
  }

  // Read-only inspection avoids adding production DI/debug accessors. State
  // observations supplement behavioral positive controls; they are not the
  // only assertions and never replace production functions.
  private func presenter(_ controller: RadiusNativeBrowserShellController) throws
    -> RadiusNativePaneDragPresenter {
    try XCTUnwrap(Mirror(reflecting: controller).children
      .first { $0.label == "paneDragPresenter" }?.value as? RadiusNativePaneDragPresenter)
  }

  private func root(_ physical: NSWindow) throws -> NSView {
    try XCTUnwrap(physical.contentView?.subviews.first {
      $0.accessibilityIdentifier() == "radius.native-shell.root"
    })
  }

  private func event(_ type: NSEvent.EventType, in window: NSWindow?) throws -> NSEvent {
    try XCTUnwrap(NSEvent.mouseEvent(with: type, location: .init(x: 200, y: 200),
      modifierFlags: [], timestamp: 1, windowNumber: window?.windowNumber ?? 0,
      context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
  }

  private func press(_ presenter: RadiusNativePaneDragPresenter, physical: NSWindow,
                     click: @escaping () -> Void = {}) throws {
    let bounds = CGRect(x: 0, y: 0, width: 1000, height: 700)
    let slot = RadiusNativeTabSlot(id: "slot", root: .split(id: "split", axis: .horizontal,
      children: [.leaf(id: "a", tabId: 1), .leaf(id: "b", tabId: 2)], sizes: [1, 1]))
    let panes = ["a": CGRect(x: 0, y: 0, width: 500, height: 700),
      "b": CGRect(x: 500, y: 0, width: 500, height: 700)]
    presenter.configure(.init(
      projection: try RadiusNativePaneKitAdapter.project(slot: slot, revision: 7, focusedCellID: "a"),
      bounds: bounds, panes: panes, viewports: panes, titles: ["a": "A", "b": "B"],
      dark: false, accentColor: .systemBlue))
    XCTAssertTrue(try presenter.press(cellID: "a",
      event: event(.leftMouseDown, in: physical), click: click))
    XCTAssertTrue(presenter.active, "Positive control: actual press installed a live interaction")
    XCTAssertFalse(presenter.presenting, "No native compositor acquisition is exercised")
  }

  private func assertStopped(_ presenter: RadiusNativePaneDragPresenter,
                             file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertFalse(presenter.active, file: file, line: line)
    XCTAssertFalse(presenter.presenting, file: file, line: line)
    XCTAssertFalse(presenter.animating, file: file, line: line)
    let fields = Dictionary(uniqueKeysWithValues: Mirror(reflecting: presenter).children
      .compactMap { child in child.label.map { ($0, child.value) } })
    for name in ["monitor", "readiness", "preparation", "client", "surfaces"] {
      guard let value = fields[name] else { XCTFail("Missing observed field \(name)", file: file, line: line); continue }
      XCTAssertTrue(Mirror(reflecting: value).children.isEmpty,
        "\(name) must be released", file: file, line: line)
    }
    XCTAssertEqual((fields["observers"] as? [NSObjectProtocol])?.count, 0, file: file, line: line)
  }

  func testReleasedLogicalSourceCannotReattachOrFallbackToSurvivingPhysicalHost() throws {
    try fixture {
      let physical = window(), destination = window()
      defer { physical.close(); destination.close() }
      weak var releasedView: NSView?
      weak var releasedPresenter: RadiusNativePaneDragPresenter?
      // Creation/getters must also be inside this pool: AppKit autoreleases
      // contentView reads, which otherwise outlive the destruction assertion.
      let shell = try autoreleasepool {
        let logical = window()
        defer { logical.contentView = nil; logical.close() }
        releasedView = logical.contentView
        let shell = try controller(physical: physical, logical: logical)
        releasedPresenter = try presenter(shell)
        try press(try presenter(shell), physical: physical)
        return shell
      }
      defer { shell.detach() }
      XCTAssertNil(releasedView, "Neither controller nor presenter may retain the logical NSView")
      XCTAssertNotNil(physical.contentView)
      XCTAssertFalse(shell.rehost(to: try XCTUnwrap(destination.contentView)),
        "A surviving physical window cannot become an implicit logical model")
      XCTAssertNil(releasedPresenter, "Failed reattach still disposes the old active presenter")
      XCTAssertFalse(physical.contentView!.subviews.contains {
        $0.accessibilityIdentifier() == "radius.native-shell.root"
      })
      XCTAssertFalse(destination.contentView!.subviews.contains {
        $0.accessibilityIdentifier() == "radius.native-shell.root"
      })
      XCTAssertFalse(physical.isVisible); XCTAssertFalse(destination.isVisible)
    }
  }

  func testRehostCancelsOldInteractionAndReleasesPresenterBeforeNewInput() throws {
    try fixture {
      let logical = window(), first = window(), second = window()
      defer { logical.close(); first.close(); second.close() }
      let shell = try controller(physical: first, logical: logical)
      defer { shell.detach() }
      var old: RadiusNativePaneDragPresenter? = try presenter(shell)
      weak var released: RadiusNativePaneDragPresenter?
      released = old
      var clicks = 0
      try press(try XCTUnwrap(old), physical: first) { clicks += 1 }
      XCTAssertTrue(shell.rehost(to: try XCTUnwrap(second.contentView)))
      assertStopped(try XCTUnwrap(old))
      XCTAssertEqual(clicks, 0, "Rehost cancels; it must not synthesize a click")
      old = nil
      XCTAssertNil(released)
      XCTAssertTrue(shell.modelSourceView === logical.contentView)
      XCTAssertTrue(try root(second).window === second)
      let current = try presenter(shell)
      try press(current, physical: second) { clicks += 1 }
      NotificationCenter.default.post(name: NSWindow.willCloseNotification, object: first)
      XCTAssertTrue(current.active, "Old physical-window observers must not cancel the new presenter")
      NSApplication.shared.sendEvent(try event(.leftMouseUp, in: second))
      assertStopped(current)
      XCTAssertEqual(clicks, 1, "The new physical window still accepts real process-local input")
      try press(current, physical: second) { clicks += 1 }
      NSApplication.shared.sendEvent(try event(.leftMouseDragged, in: first))
      assertStopped(current)
      XCTAssertEqual(clicks, 1, "Old physical-window input cannot act on the rehosted presenter")
      XCTAssertFalse([logical, first, second].contains { $0.isVisible })
    }
  }

  func testForeignLogicalAndWindowlessInputCannotCommitAnOwnedPress() throws {
    try fixture {
      let logical = window(), physical = window(), foreign = window()
      defer { logical.close(); physical.close(); foreign.close() }
      let shell = try controller(physical: physical, logical: logical)
      defer { shell.detach() }
      let drag = try presenter(shell)
      var clicks = 0
      // Positive control must run before rejection checks (not a disabled presenter).
      try press(drag, physical: physical) { clicks += 1 }
      NSApplication.shared.sendEvent(try event(.leftMouseUp, in: physical))
      XCTAssertEqual(clicks, 1); assertStopped(drag)
      for wrongWindow: TrackingWindow? in [logical, foreign, nil] {
        for type: NSEvent.EventType in [.leftMouseDragged, .leftMouseUp] {
          try press(drag, physical: physical) { clicks += 1 }
          let receivedBefore = wrongWindow?.receivedMouseEvents
          NSApplication.shared.sendEvent(try event(type, in: wrongWindow))
          assertStopped(drag)
          if let wrongWindow, let receivedBefore {
            XCTAssertEqual(wrongWindow.receivedMouseEvents, receivedBefore + 1,
              "Cancelling the owned drag must not swallow another window's input")
          }
          NSApplication.shared.sendEvent(try event(.leftMouseUp, in: physical))
          XCTAssertEqual(clicks, 1, "Foreign input cancels without committing or leaving a stale click")
        }
      }
      for wrongWindow in [logical, foreign] {
        XCTAssertFalse(try drag.press(cellID: "a",
          event: event(.leftMouseDown, in: wrongWindow), click: { clicks += 1 }))
        assertStopped(drag)
      }
      XCTAssertFalse([logical, physical, foreign].contains { $0.isVisible })
    }
  }

  func testDetachCancelsActiveInteractionAndOldNotificationsCannotReachNextOwner() throws {
    try fixture {
      let logical = window(), physical = window()
      defer { logical.close(); physical.close() }
      let shell = try controller(physical: physical, logical: logical)
      defer { shell.detach() }
      let old = try presenter(shell)
      var cancellations = 0
      old.onPresentation = { active in if !active { cancellations += 1 } }
      try press(old, physical: physical)
      shell.detach()
      assertStopped(old)
      XCTAssertTrue(shell.attach())
      let next = try presenter(shell)
      XCTAssertFalse(old === next)
      try press(next, physical: physical)
      NotificationCenter.default.post(name: NSWindow.willMiniaturizeNotification, object: physical)
      assertStopped(next)
      XCTAssertEqual(cancellations, 0, "Detach clears the old presentation callback before cancellation")
      XCTAssertFalse(logical.isVisible); XCTAssertFalse(physical.isVisible)
    }
  }
}

#if RADIUS_MODEL_OWNER_LIFETIME_STANDALONE
// Optional direct runner against an existing enable-testing library. Avoids
// unrelated baseline Swift test compilation failures; never rebuilds the donor.
@main
enum ModelOwnerLifetimeStandaloneRunner {
  @MainActor static func main() {
    NSApplication.shared.setActivationPolicy(.prohibited)
    let suite = RadiusNativeModelOwnerLifetimeTests.defaultTestSuite
    suite.run()
    guard let result = suite.testRun, result.executionCount == 4 else { exit(2) }
    exit(result.totalFailureCount == 0 ? 0 : 1)
  }
}
#endif
