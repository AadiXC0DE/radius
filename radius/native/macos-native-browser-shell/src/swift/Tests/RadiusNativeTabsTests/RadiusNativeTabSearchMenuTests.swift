import AppKit
import Testing

@testable import RadiusNativeTabs

@Suite("Native tab search menu", .serialized)
struct RadiusNativeTabSearchMenuTests {
  @Test("placement decoding preserves upward requests and older header placements")
  func placementDecoding() throws {
    for (value, expected) in [("above", RadiusNativeTabSearchPlacement.above),
      ("left", .left), ("below", .below), ("unknown", .below)] {
      let request = try JSONDecoder().decode(RadiusNativeTabSearchRequest.self,
        from: Data("{\"placement\":\"\(value)\"}".utf8))
      #expect(request.placement == expected)
    }
    let request = try JSONDecoder().decode(RadiusNativeTabSearchRequest.self, from: Data("{}".utf8))
    #expect(request.placement == .below)
  }

  @MainActor
  private final class FlippedAnchor: NSView {
    override var isFlipped: Bool { true }
  }

  @Test("footer menus grow upward with a fixed gap for either AppKit coordinate system")
  @MainActor
  func upwardPlacement() {
    for flipped in [false, true] {
      let source = flipped ? FlippedAnchor() : NSView()
      source.bounds = CGRect(x: 3, y: 7, width: 28, height: 24)
      for height: CGFloat in [120, 250, 460] {
        let anchor = RadiusNativeTabSearchPresentation.anchorPoint(sourceView: source,
          menuSize: CGSize(width: 320, height: height), placement: .above)
        #expect(anchor.x == source.bounds.minX)
        if flipped {
          #expect(anchor.y + height == source.bounds.minY - 4)
        } else {
          #expect(anchor.y - height == source.bounds.maxY + 4)
        }
      }
    }
  }

  @Test("top-bar placements remain below the control with their original horizontal alignment")
  @MainActor
  func downwardPlacement() {
    for flipped in [false, true] {
      let source = flipped ? FlippedAnchor() : NSView()
      source.bounds = CGRect(x: 3, y: 7, width: 28, height: 24)
      for placement in [RadiusNativeTabSearchPlacement.below, .left] {
        let anchor = RadiusNativeTabSearchPresentation.anchorPoint(sourceView: source,
          menuSize: CGSize(width: 320, height: 250), placement: placement)
        #expect(anchor.x == (placement == .below ? source.bounds.maxX - 320 : source.bounds.minX))
        #expect(anchor.y == (flipped ? source.bounds.maxY + 4 : source.bounds.minY - 4))
      }
    }
  }

  @Test("real AppKit tab search appears above its footer anchor",
    .enabled(if: ProcessInfo.processInfo.environment["RADIUS_TAB_SEARCH_PLACEMENT_VERIFY"] == "1"))
  @MainActor
  func presentedMenuPlacement() throws {
    let env = ProcessInfo.processInfo.environment
    let displayID = try #require(env["CODEX_VIRTUAL_DISPLAY_ID"].flatMap(UInt32.init))
    let screen = try #require(NSScreen.screens.first {
      ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == displayID
    })
    let foregroundPID = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let window = NSPanel(contentRect: CGRect(x: screen.frame.minX + 40,
      y: screen.frame.minY + 300, width: 640, height: 500),
      styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    window.hidesOnDeactivate = false
    defer { window.close() }
    #expect(screen.frame.contains(window.frame))
    let source = NSView(frame: CGRect(x: 20, y: 20, width: 28, height: 28))
    try #require(window.contentView).addSubview(source)
    window.orderFront(nil)
    let sourceFrame = window.convertToScreen(source.convert(source.bounds, to: nil))
    let request = try JSONDecoder().decode(RadiusNativeTabSearchRequest.self, from: Data("""
      {"placement":"above","tabs":[
        {"tabId":1,"title":"Owned Alpha","url":"https://alpha.test"},
        {"tabId":2,"title":"Owned Beta","url":"https://beta.test"}
      ]}
      """.utf8))
    var responses: [RadiusNativeTabSearchResponse] = []
    let session = RadiusNativeTabSearchMenuSession(promptId: "placement-test", request: request,
      sourceView: source, onPreview: { _ in }, onResolve: { responses.append($0) })
    var menuFrame: CGRect?
    @MainActor func descendants(_ view: NSView) -> [NSView] {
      [view] + view.subviews.flatMap { descendants($0) }
    }
    let timer = Timer(timeInterval: 0.2, repeats: false) { _ in
      MainActor.assumeIsolated {
        let field = NSApp.windows.compactMap(\.contentView).flatMap { descendants($0) }.first {
          $0.accessibilityIdentifier() == "radius.tab-search.search-field"
        }
        menuFrame = field?.window?.frame
        session.dismiss()
      }
    }
    RunLoop.main.add(timer, forMode: .eventTracking)
    RunLoop.main.add(timer, forMode: .default)
    defer { timer.invalidate() }
    session.present()
    let frame = try #require(menuFrame)
    #expect(frame.minY >= sourceFrame.maxY)
    #expect(frame.minY - sourceFrame.maxY < 12)
    #expect(screen.frame.contains(frame))
    #expect(responses == [.dismissed])
    #expect(NSWorkspace.shared.frontmostApplication?.processIdentifier == foregroundPID)
  }

  @Test("request decoding bounds and de-duplicates browser records")
  func requestDecoding() throws {
    let tabs = (0..<505).map { index in
      "{\"tabId\":\(index % 501 + 1),\"title\":\"Tab \(index)\",\"url\":\"https://example.com/\(index)\"}"
    }.joined(separator: ",")
    let data = "{\"tabs\":[\(tabs)],\"recentlyClosedEntries\":[{\"id\":\"recent\",\"type\":\"window\",\"title\":\"Window\",\"tabCount\":3}],\"appearance\":\"dark\"}".data(using: .utf8)!

    let request = try JSONDecoder().decode(RadiusNativeTabSearchRequest.self, from: data)

    #expect(request.tabs.count == 500)
    #expect(request.recentlyClosedEntries.count == 1)
    #expect(request.recentlyClosedEntries[0].displayTitle == "Window (3)")
    #expect(request.appearance == "dark")
  }

  @Test("empty-query and search filtering follow the legacy visibility contract")
  func filtering() throws {
    let data = """
    {"tabs":[
      {"tabId":1,"title":"Alpha","url":"https://one.test"},
      {"tabId":2,"title":"Beta","url":"https://two.test"},
      {"tabId":3,"title":"Three","url":"https://three.test"},
      {"tabId":4,"title":"Four","url":"https://four.test"},
      {"tabId":5,"title":"Five","url":"https://five.test"},
      {"tabId":6,"title":"Six","url":"https://six.test"}
    ]}
    """.data(using: .utf8)!
    let request = try JSONDecoder().decode(RadiusNativeTabSearchRequest.self, from: data)

    #expect(RadiusNativeTabSearchPresentation.visibleOpenTabIDs(entries: request.tabs, query: "") == [1, 2, 3, 4, 5])
    #expect(RadiusNativeTabSearchPresentation.visibleOpenTabIDs(entries: request.tabs, query: "TWO") == [2])
    #expect(RadiusNativeTabSearchPresentation.visibleOpenTabIDs(entries: request.tabs, query: "six.test") == [6])
  }

  @Test("response encoding preserves recently closed identity")
  func responseEncoding() throws {
    let response = RadiusNativeTabSearchResponse(
      action: .restoreRecentlyClosed,
      tabId: nil,
      recentlyClosedEntryId: "recent-1",
      recentlyClosedEntryType: .tabGroup
    )
    let json = String(decoding: try JSONEncoder().encode(response), as: UTF8.self)

    #expect(json.contains("restore-recently-closed"))
    #expect(json.contains("recent-1"))
    #expect(json.contains("tabGroup"))
  }
}
