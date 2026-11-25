import AppKit
import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeAddProjectDialogTests: XCTestCase {
  private func request(_ json: String) throws -> RadiusNativeAddProjectDialogRequest {
    try JSONDecoder().decode(RadiusNativeAddProjectDialogRequest.self, from: Data(json.utf8))
  }

  private static let mixed = #"""
    {"id":"machine:mini","name":"mini","detail":"devrunner@workstation-mini.local","state":"added","machine":"mini"},
    {"id":"host:studio","name":"studio","detail":"michael@workstation-studio.local","state":"available","actionLabel":"Add"},
    {"id":"host:builder","name":"builder","detail":"builder@workstation-studio.local","state":"working","message":"Installing Radius on builder (this downloads about 320 MB there)"},
    {"id":"host:studio-default","name":"studio-default","detail":"runner@192.0.2.10","state":"needs-terminal","message":"studio-default wants a login typed by a person (a password, a passphrase or a code). Run this in a terminal, then come back:","command":"radius machine add studio-default","actionLabel":"Try Again"},
    {"id":"host:old","name":"old-mini","detail":"me@old-mini.local","state":"needs-install","message":"Radius is not installed on old-mini.","actionLabel":"Install Radius"},
    {"id":"host:gone","name":"gone","detail":"me@gone.local","state":"failed","message":"Cannot reach gone: ssh: connect to host gone.local port 22: Operation timed out","actionLabel":"Try Again"}
    """#

  private func otherMac(_ machines: String = RadiusNativeAddProjectDialogTests.mixed, dark: Bool = false, extra: String = "") throws -> RadiusNativeAddProjectDialogRequest {
    try request(#"{"dark":\#(dark),"source":"other-mac","machines":[\#(machines)]\#(extra)}"#)
  }

  @MainActor private func host(
    _ request: RadiusNativeAddProjectDialogRequest,
    size: CGSize = CGSize(width: 1000, height: 760)
  ) -> (NSWindow, NSView, RadiusNativeAddProjectDialogSession, () -> [RadiusNativeAddProjectDialogEvent]) {
    let window = NSWindow(contentRect: CGRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
    let root = NSView(frame: CGRect(origin: .zero, size: size))
    root.wantsLayer = true
    root.layer?.backgroundColor = (request.dark ? NSColor(white: 0.12, alpha: 1) : NSColor(white: 0.96, alpha: 1)).cgColor
    window.contentView = root
    final class Box { var events: [RadiusNativeAddProjectDialogEvent] = [] }
    let box = Box()
    let session = RadiusNativeAddProjectDialogSession(
      promptId: "prompt-1",
      request: request,
      rootView: root,
      overlayFrame: root.bounds
    ) { box.events.append($0) }
    return (window, root, session, { box.events })
  }

  func testRequestDecodingIsBoundedAndForgiving() throws {
    let decoded = try otherMac()
    XCTAssertEqual(decoded.source, .otherMac)
    XCTAssertFalse(decoded.dark)
    XCTAssertEqual(decoded.machines.map(\.state), [.added, .available, .working, .needsTerminal, .needsInstall, .failed])
    XCTAssertEqual(decoded.machines[0].machine, "mini")
    XCTAssertEqual(decoded.machines[3].command, "radius machine add studio-default")
    XCTAssertEqual(decoded.machines[1].actionLabel, "Add")

    // Nothing but what is needed has to be sent, a row without an id is dropped, and an unknown state reads as a failure.
    let sparse = try request(#"{"machines":[{"id":"","name":"x"},{"id":"host:a","name":"a","state":"something-new"}]}"#)
    XCTAssertEqual(sparse.source, .thisMac)
    XCTAssertEqual(sparse.machines.map(\.id), ["host:a"])
    XCTAssertEqual(sparse.machines[0].state, .failed)
    XCTAssertEqual(sparse.machinesNote, "")
    XCTAssertFalse(sparse.busy)

    let long = String(repeating: "m", count: 5_000)
    let bounded = try request(#"{"machines":[{"id":"host:a","name":"a","state":"failed","message":"\#(long)"}],"folderError":"\#(long)"}"#)
    XCTAssertEqual(bounded.machines[0].message.count, 2_000)
    XCTAssertEqual(bounded.folderError.count, 2_000)
  }

  func testEventsEncodeAsActionsWithTheirArguments() throws {
    func json(_ event: RadiusNativeAddProjectDialogEvent) throws -> [String: String] {
      try JSONDecoder().decode([String: String].self, from: JSONEncoder().encode(event))
    }
    XCTAssertEqual(try json(.cancel), ["action": "cancel"])
    XCTAssertEqual(try json(.chooseLocalFolder), ["action": "choose-local-folder"])
    XCTAssertEqual(try json(.addMachine(id: "host:studio")), ["action": "add-machine", "id": "host:studio"])
    XCTAssertEqual(try json(.addTarget(target: "me@host")), ["action": "add-target", "target": "me@host"])
    XCTAssertEqual(
      try json(.addRemoteProject(machine: "mini", folder: "~/code")),
      ["action": "add-remote-project", "machine": "mini", "folder": "~/code"]
    )
    XCTAssertTrue(RadiusNativeAddProjectDialogEvent.cancel.closesDialog)
    XCTAssertTrue(RadiusNativeAddProjectDialogEvent.chooseLocalFolder.closesDialog)
    XCTAssertFalse(RadiusNativeAddProjectDialogEvent.addMachine(id: "x").closesDialog)
    XCTAssertFalse(RadiusNativeAddProjectDialogEvent.addRemoteProject(machine: "m", folder: "").closesDialog)
  }

  func testTypedTargetsAreOneWordThatSshWouldNotReadAsAnOption() {
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    XCTAssertEqual(Presentation.usableTarget("  me@studio.local "), "me@studio.local")
    XCTAssertEqual(Presentation.usableTarget("studio:2222"), "studio:2222")
    XCTAssertNil(Presentation.usableTarget(""))
    XCTAssertNil(Presentation.usableTarget("   "))
    XCTAssertNil(Presentation.usableTarget("-oProxyCommand=evil"))
    XCTAssertNil(Presentation.usableTarget("me@host extra"))
  }

  func testTheMacForTheProjectIsTheOnePickedOrOneJustAdded() throws {
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    let before = try otherMac().machines
    // One added Mac: it is the one.
    XCTAssertEqual(Presentation.selectedMachine(current: nil, previous: [], next: before), "mini")
    // A host the person added while the card was open becomes the one, over what was picked.
    let after = try otherMac(#"""
      {"id":"machine:mini","name":"mini","detail":"","state":"added","machine":"mini"},
      {"id":"host:studio","name":"studio","detail":"","state":"added","machine":"studio"}
      """#).machines
    XCTAssertEqual(Presentation.selectedMachine(current: "mini", previous: before, next: after), "studio")
    // Nothing new: what was picked stays, and with none picked it is the first.
    XCTAssertEqual(Presentation.selectedMachine(current: "studio", previous: after, next: after), "studio")
    XCTAssertEqual(Presentation.selectedMachine(current: nil, previous: after, next: after), "mini")
    XCTAssertEqual(Presentation.selectedMachine(current: nil, previous: [], next: after), "mini")
    XCTAssertNil(Presentation.selectedMachine(current: "mini", previous: after, next: []))
    // The picked Mac was removed elsewhere.
    XCTAssertEqual(Presentation.selectedMachine(current: "studio", previous: after, next: before), "mini")
  }

  func testCopyPutsTheCommandOnThePasteboardItIsGiven() {
    let pasteboard = NSPasteboard.withUniqueName()
    defer { pasteboard.releaseGlobally() }
    RadiusNativeAddProjectDialogPresentation.copy("radius machine add 'my host'", to: pasteboard)
    XCTAssertEqual(pasteboard.string(forType: .string), "radius machine add 'my host'")
  }

  @MainActor func testAFolderOnThisMacHandsOverToTheFolderPickerAndTheCardIsGone() throws {
    let (window, root, session, events) = host(try request(#"{"source":"this-mac"}"#))
    XCTAssertTrue(session.present())
    let overlay = try XCTUnwrap(session.overlay)
    XCTAssertTrue(overlay.superview === root)
    XCTAssertEqual(overlay.debugPrimaryTitle, "Choose Folder…")
    XCTAssertTrue(overlay.debugPrimaryEnabled)
    XCTAssertEqual(overlay.debugCardFrame.width, RadiusNativeAddProjectDialogStyle.width)
    XCTAssertEqual(overlay.debugCardFrame.midX, root.bounds.midX, accuracy: 1)
    XCTAssertLessThan(overlay.debugCardFrame.height, 220, "nothing about other Macs is shown")

    overlay.debugPressPrimary()
    XCTAssertEqual(events(), [.chooseLocalFolder])
    XCTAssertFalse(session.isVisible)
    // Closed once: nothing more is said, and an update finds no card.
    XCTAssertFalse(session.dismiss(notify: .cancel))
    XCTAssertFalse(session.update(try request(#"{"source":"this-mac"}"#)))
    XCTAssertEqual(events(), [.chooseLocalFolder])
    XCTAssertFalse(window.isVisible)
  }

  @MainActor func testCancelAndBeingTakenAwayAreEachSaidOnce() throws {
    let (_, _, session, events) = host(try request(#"{"source":"this-mac"}"#))
    XCTAssertTrue(session.present())
    session.overlay?.debugPressCancel()
    XCTAssertEqual(events(), [.cancel])
    XCTAssertFalse(session.isVisible)

    // Taken away by the window (a Space change): reported as a cancel.
    let (_, _, taken, takenEvents) = host(try request(#"{"source":"this-mac"}"#))
    XCTAssertTrue(taken.present())
    XCTAssertTrue(taken.dismiss(notify: .cancel))
    XCTAssertEqual(takenEvents(), [.cancel])
    // Hidden by whoever opened it: not a word.
    let (_, _, hidden, hiddenEvents) = host(try request(#"{"source":"this-mac"}"#))
    XCTAssertTrue(hidden.present())
    XCTAssertTrue(hidden.dismiss())
    XCTAssertEqual(hiddenEvents(), [])
  }

  @MainActor func testAnotherMacListsMacsAndHostsAndReportsWhatIsPressed() throws {
    let (_, _, session, events) = host(try otherMac())
    XCTAssertTrue(session.present())
    let overlay = try XCTUnwrap(session.overlay)
    XCTAssertEqual(overlay.debugRowCount, 6)
    XCTAssertEqual(overlay.debugPrimaryTitle, "Add Project")
    // The one added Mac is the one the project goes on.
    XCTAssertEqual(overlay.selectedMachine, "mini")
    XCTAssertEqual(overlay.debugFolderHeader, "Folder on mini")
    XCTAssertTrue(overlay.debugPrimaryEnabled)

    // A row that has something to say is taller than one that does not, and the list scrolls past its cap.
    XCTAssertEqual(overlay.debugRowFrame(0).height, RadiusNativeAddProjectDialogStyle.rowMinHeight)
    XCTAssertGreaterThan(overlay.debugRowFrame(3).height, overlay.debugRowFrame(2).height)
    XCTAssertGreaterThan(overlay.debugRowFrame(2).height, overlay.debugRowFrame(1).height)
    XCTAssertEqual(overlay.debugListFrame.height, RadiusNativeAddProjectDialogStyle.listMaxHeight)
    XCTAssertTrue(overlay.bounds.contains(overlay.debugCardFrame))

    overlay.debugPressRowAction(1)
    overlay.debugPressRowAction(4)
    XCTAssertEqual(events(), [.addMachine(id: "host:studio"), .addMachine(id: "host:old")])

    // A typed destination is sent once and the field is emptied; nothing usable sends nothing.
    overlay.debugPressTargetAdd()
    overlay.debugTypeTarget("-oProxyCommand=evil")
    overlay.debugPressTargetAdd()
    XCTAssertEqual(events().count, 2, "nothing usable was typed, so nothing was sent")
    overlay.debugTypeTarget(" me@new-mac.local ")
    XCTAssertTrue(overlay.debugTargetEnabled)
    overlay.debugPressTargetAdd()
    XCTAssertEqual(events().last, .addTarget(target: "me@new-mac.local"))
    XCTAssertEqual(events().count, 3)

    // The project: the picked Mac and what was typed, trimmed; empty is that Mac's home folder.
    overlay.debugPressPrimary()
    XCTAssertEqual(events().last, .addRemoteProject(machine: "mini", folder: ""))
    overlay.debugTypeFolder("  ~/code/app ")
    overlay.debugPressPrimary()
    XCTAssertEqual(events().last, .addRemoteProject(machine: "mini", folder: "~/code/app"))
    XCTAssertTrue(session.isVisible, "the card stays while the folder is checked")
  }

  @MainActor func testUpdatesKeepWhatThePersonIsDoingAndSayWhatWentWrong() throws {
    let (_, _, session, events) = host(try otherMac(#"""
      {"id":"host:studio","name":"studio","detail":"michael@studio.local","state":"available","actionLabel":"Add"}
      """#))
    XCTAssertTrue(session.present())
    let overlay = try XCTUnwrap(session.overlay)
    // No Mac yet: no project can be added, and the folder has no Mac to be on.
    XCTAssertNil(overlay.selectedMachine)
    XCTAssertFalse(overlay.debugPrimaryEnabled)
    XCTAssertEqual(overlay.debugFolderHeader, "Folder")
    overlay.debugPressPrimary()
    XCTAssertEqual(events(), [])

    overlay.debugTypeTarget("half-typed")
    // The host was added: it is picked without a click, and what was being typed is still there.
    XCTAssertTrue(session.update(try otherMac(#"""
      {"id":"host:studio","name":"studio","detail":"michael@studio.local","state":"added","machine":"studio"}
      """#)))
    XCTAssertEqual(overlay.selectedMachine, "studio")
    XCTAssertEqual(overlay.debugFolderHeader, "Folder on studio")
    XCTAssertTrue(overlay.debugPrimaryEnabled)
    overlay.debugPressTargetAdd()
    XCTAssertEqual(events(), [.addTarget(target: "half-typed")], "the typed destination survived the update")

    // The folder is being checked: nothing can be pressed twice.
    let added = #"{"id":"host:studio","name":"studio","detail":"michael@studio.local","state":"added","machine":"studio"}"#
    XCTAssertTrue(session.update(try otherMac(added, extra: #","busy":true"#)))
    XCTAssertFalse(overlay.debugPrimaryEnabled)
    XCTAssertEqual(overlay.debugNote, "Checking the folder…")
    XCTAssertFalse(overlay.debugTargetEnabled)
    overlay.debugPressPrimary()
    XCTAssertEqual(events().count, 1)

    // It was not there: said under the field, and gone as soon as the person types again.
    let missing = "There is no folder /Users/me/app on studio."
    XCTAssertTrue(session.update(try otherMac(added, extra: #","folderError":"\#(missing)""#)))
    XCTAssertEqual(overlay.debugNote, missing)
    XCTAssertTrue(overlay.debugPrimaryEnabled)
    let withError = overlay.debugCardFrame.height
    overlay.debugTypeFolder("~/app")
    XCTAssertEqual(overlay.debugNote, "")
    XCTAssertLessThan(overlay.debugCardFrame.height, withError)
    // The same answer to a second try is shown again.
    XCTAssertTrue(session.update(try otherMac(added, extra: #","busy":true"#)))
    XCTAssertTrue(session.update(try otherMac(added, extra: #","folderError":"\#(missing)""#)))
    XCTAssertEqual(overlay.debugNote, missing)

    // Picking between two added Macs.
    XCTAssertTrue(session.update(try otherMac(#"""
      {"id":"host:studio","name":"studio","detail":"","state":"added","machine":"studio"},
      {"id":"machine:mini","name":"mini","detail":"","state":"added","machine":"mini"}
      """#)))
    XCTAssertEqual(overlay.selectedMachine, "studio")
    overlay.debugSelectRow(1)
    XCTAssertEqual(overlay.selectedMachine, "mini")
    overlay.debugPressPrimary()
    XCTAssertEqual(events().last, .addRemoteProject(machine: "mini", folder: "~/app"))
  }

  @MainActor func testSwitchingBetweenThisMacAndAnotherChangesTheCardNotTheWindow() throws {
    let (_, _, session, events) = host(try request(#"{"source":"this-mac","machines":[],"machinesNote":"Your ssh config lists no hosts."}"#))
    XCTAssertTrue(session.present())
    let overlay = try XCTUnwrap(session.overlay)
    let small = overlay.debugCardFrame.height
    overlay.setSource(.otherMac)
    XCTAssertEqual(overlay.source, .otherMac)
    XCTAssertGreaterThan(overlay.debugCardFrame.height, small)
    XCTAssertEqual(overlay.debugRowCount, 0)
    XCTAssertFalse(overlay.debugPrimaryEnabled)
    // An update from the main process does not move the person back.
    XCTAssertTrue(session.update(try request(#"{"source":"this-mac","machines":[],"machinesNote":"Your ssh config lists no hosts."}"#)))
    XCTAssertEqual(overlay.source, .otherMac)
    overlay.setSource(.thisMac)
    XCTAssertEqual(overlay.debugCardFrame.height, small)
    XCTAssertEqual(events(), [])
  }

  @MainActor func testTheCardFitsTheShortestWindowItIsShownInWhateverItHasToSay() throws {
    typealias Style = RadiusNativeAddProjectDialogStyle
    let long = String(repeating: "There is no folder /Users/me/a/very/long/path on mini. ", count: 12)
    let rows = (0..<12).map { #"{"id":"host:h\#($0)","name":"host-\#($0)","detail":"me@host-\#($0).local","state":"needs-terminal","message":"host-\#($0) wants a login typed by a person (a password, a passphrase or a code). Run this in a terminal, then come back:","command":"radius machine add host-\#($0)","actionLabel":"Try Again"}"# }
      .joined(separator: ",")
    let added = #"{"id":"machine:mini","name":"mini","detail":"","state":"added","machine":"mini"},"#
    for height in [Style.minimumWindowHeight, 640, 760, 1400] {
      let (_, root, session, _) = host(
        try otherMac(added + rows, extra: #","folderError":"\#(long)""#),
        size: CGSize(width: 900, height: height)
      )
      XCTAssertTrue(session.present(), "\(height)")
      let overlay = try XCTUnwrap(session.overlay)
      XCTAssertFalse(overlay.debugNote.isEmpty)
      let inset = Style.outerInset
      XCTAssertTrue(root.bounds.insetBy(dx: inset, dy: inset).contains(overlay.debugCardFrame), "the whole card is in a \(height)-point window: \(overlay.debugCardFrame)")
      XCTAssertGreaterThanOrEqual(overlay.debugListFrame.height, Style.listMinHeight)
      XCTAssertLessThanOrEqual(overlay.debugListFrame.height, Style.listMaxHeight)
      if height == Style.minimumWindowHeight {
        // The least window is exactly the card at its tallest with the list cut down: the two are held together here.
        XCTAssertEqual(overlay.debugListFrame.height, Style.listMinHeight)
        XCTAssertEqual(overlay.debugCardFrame.height, Style.otherMacChromeHeight + Style.listMinHeight)
      }
      if height >= 760 { XCTAssertEqual(overlay.debugListFrame.height, Style.listMaxHeight) }
      // Growing and shrinking the window keeps it so.
      XCTAssertTrue(session.updateOverlayFrame(CGRect(x: 0, y: 0, width: 900, height: Style.minimumWindowHeight)))
      overlay.layoutSubtreeIfNeeded()
      XCTAssertTrue(overlay.bounds.insetBy(dx: inset, dy: inset).contains(overlay.debugCardFrame))
    }
  }

  @MainActor func testAWindowTooSmallForTheCardDoesNotShowItAndShrinkingClosesIt() throws {
    let (_, _, cramped, _) = host(try otherMac(), size: CGSize(width: 420, height: 300))
    XCTAssertFalse(cramped.present())
    XCTAssertFalse(cramped.isVisible)
    // A point short of where the tallest card fits is too short, even on the this-Mac side: it can be switched.
    let (_, _, short, _) = host(try request(#"{"source":"this-mac"}"#), size: CGSize(width: 900, height: RadiusNativeAddProjectDialogStyle.minimumWindowHeight - 1))
    XCTAssertFalse(short.present())

    let (_, _, session, events) = host(try otherMac())
    XCTAssertTrue(session.present())
    XCTAssertTrue(session.updateOverlayFrame(CGRect(x: 0, y: 0, width: 800, height: 700)))
    XCTAssertEqual(session.overlay?.frame.size, CGSize(width: 800, height: 700))
    XCTAssertFalse(session.updateOverlayFrame(CGRect(x: 0, y: 0, width: 300, height: 200)))
    XCTAssertFalse(session.isVisible)
    XCTAssertEqual(events(), [.cancel])
  }

  /// The card as the sidebar's own controller shows it, in a window that is never put on screen.
  @MainActor private func shell(
    _ body: (NSWindow, RadiusNativeBrowserShellController) throws -> Void
  ) throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1100, height: 760),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let content = try XCTUnwrap(window.contentView)
    let suite = "AddProjectDialog.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let state = RadiusNativeBrowserShellState(shellId: "add-project", activeTabId: 1,
      sidebarWidth: 250, singlePaneLayout: .init(enabled: true, targetWebContentsId: 1),
      tabs: [.init(tabId: 1, title: "Example", url: "https://example.test", active: true)])
    let controller = RadiusNativeBrowserShellController(sourceView: content, state: state,
      intentDelivery: .legacyJSON { _ in }, sidebarPreferenceStore: .init(defaults: defaults))
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    try body(window, controller)
    XCTAssertFalse(window.isVisible)
  }

  @MainActor private func press(_ code: UInt16, in window: NSWindow) throws {
    let event = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero,
      modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
      characters: code == 36 ? "\r" : "\u{1b}", charactersIgnoringModifiers: "",
      isARepeat: false, keyCode: code))
    try XCTUnwrap(window.firstResponder).keyDown(with: event)
  }

  @MainActor func testTheSidebarShowsTheCardOverTheWholeWindowAndItOwnsEscapeAndReturn() throws {
    try shell { window, controller in
      var events: [RadiusNativeAddProjectDialogEvent] = []
      XCTAssertTrue(controller.showAddProjectDialog(promptId: "one", request: try request(#"{"source":"this-mac"}"#)) { events.append($0) })
      let overlay = try XCTUnwrap(controller.debugAddProjectDialogOverlay)
      // Over the sidebar and the page alike, with the card in the middle of the window.
      let content = try XCTUnwrap(window.contentView)
      XCTAssertEqual(overlay.convert(overlay.bounds, to: content).size, content.bounds.size)
      XCTAssertEqual(overlay.convert(overlay.debugCardFrame, to: content).midX, content.bounds.midX, accuracy: 1)
      XCTAssertEqual((window.firstResponder as? NSView)?.accessibilityIdentifier(), "radius.add-project-dialog")

      // Return is the main button: the folder picker comes next, and the card is gone.
      try press(36, in: window)
      XCTAssertEqual(events, [.chooseLocalFolder])
      XCTAssertNil(controller.debugAddProjectDialogOverlay)
      // Whoever opened it hides it afterwards to let the callback go: there is nothing left to hide.
      XCTAssertFalse(controller.hideAddProjectDialog(promptId: "one"))

      // Escape cancels, once.
      events = []
      XCTAssertTrue(controller.showAddProjectDialog(promptId: "two", request: try otherMac()) { events.append($0) })
      try press(53, in: window)
      XCTAssertEqual(events, [.cancel])
      XCTAssertNil(controller.debugAddProjectDialogOverlay)

      // Opened again while one is up: the first is told it was cancelled. Hidden from outside: not a word.
      events = []
      var later: [RadiusNativeAddProjectDialogEvent] = []
      XCTAssertTrue(controller.showAddProjectDialog(promptId: "three", request: try otherMac()) { events.append($0) })
      XCTAssertFalse(controller.updateAddProjectDialog(promptId: "someone-else", request: try otherMac()))
      XCTAssertTrue(controller.updateAddProjectDialog(promptId: "three", request: try otherMac(dark: true)))
      XCTAssertTrue(controller.showAddProjectDialog(promptId: "four", request: try otherMac()) { later.append($0) })
      XCTAssertEqual(events, [.cancel])
      XCTAssertFalse(controller.hideAddProjectDialog(promptId: "three"))
      XCTAssertTrue(controller.hideAddProjectDialog(promptId: "four"))
      XCTAssertEqual(later, [])
      XCTAssertNil(controller.debugAddProjectDialogOverlay)

      if let directory = ProcessInfo.processInfo.environment["RADIUS_ADD_PROJECT_IMAGES"] {
        XCTAssertTrue(controller.showAddProjectDialog(promptId: "picture", request: try otherMac()) { _ in })
        content.layoutSubtreeIfNeeded()
        let bitmap = try XCTUnwrap(NSBitmapImageRep(
          bitmapDataPlanes: nil, pixelsWide: Int(content.bounds.width), pixelsHigh: Int(content.bounds.height),
          bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
          colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
        ))
        bitmap.size = content.bounds.size
        content.cacheDisplay(in: content.bounds, to: bitmap)
        try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
          .write(to: URL(fileURLWithPath: directory).appendingPathComponent("add-project-in-window.png"))
        XCTAssertTrue(controller.hideAddProjectDialog(promptId: "picture"))
      }
    }
  }

  /// Not an assertion: set RADIUS_ADD_PROJECT_IMAGES to a folder to get pictures of the card.
  @MainActor func testWritesPicturesOfTheCardWhenAsked() throws {
    guard let directory = ProcessInfo.processInfo.environment["RADIUS_ADD_PROJECT_IMAGES"] else { return }
    let cases: [(String, RadiusNativeAddProjectDialogRequest)] = [
      ("this-mac-light", try request(#"{"source":"this-mac"}"#)),
      ("this-mac-dark", try request(#"{"source":"this-mac","dark":true}"#)),
      ("other-mac-light", try otherMac()),
      ("other-mac-dark", try otherMac(dark: true)),
      ("other-mac-empty-light", try request(#"{"source":"other-mac","machines":[],"machinesNote":"Your ssh config lists no hosts. Type how ssh reaches a Mac below."}"#)),
      ("other-mac-error-dark", try otherMac(#"""
        {"id":"machine:mini","name":"mini","detail":"devrunner@workstation-mini.local","state":"added","machine":"mini"},
        {"id":"host:studio","name":"studio","detail":"michael@workstation-studio.local","state":"added","machine":"studio"}
        """#, dark: true, extra: #","folderError":"There is no folder /Users/me/app on mini. The home folder there is /Users/devrunner; it has these folders: code, Desktop, Documents, Downloads. Leave the path out to start in the home folder.""#)),
    ]
    for (name, request) in cases {
      let (_, root, session, _) = host(request, size: CGSize(width: 900, height: 720))
      XCTAssertTrue(session.present())
      let overlay = try XCTUnwrap(session.overlay)
      if name.contains("error") { overlay.debugTypeTarget("me@another-mac.local") }
      root.layoutSubtreeIfNeeded()
      let scale = 2
      let bitmap = try XCTUnwrap(NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: Int(root.bounds.width) * scale, pixelsHigh: Int(root.bounds.height) * scale,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
      ))
      bitmap.size = root.bounds.size
      root.cacheDisplay(in: root.bounds, to: bitmap)
      let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
      try png.write(to: URL(fileURLWithPath: directory).appendingPathComponent("add-project-\(name).png"))
    }
  }
}
