import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabAudioTests: XCTestCase {
  func testAudioButtonPrecedesTitleAndTogglesWithoutActivatingOrClosingTab() throws {
    _ = NSApplication.shared
    for groupId: String? in [nil, "group"] {
      let row = RadiusNativeTabRowView(item: .init(id: "tab:7", kind: .tab, tabIds: [7],
        groupId: groupId, title: "Playing video", active: false, pinned: false, collapsed: false,
        frame: .init(x: 0, y: 0, width: 360, height: 34)))
      row.tab = .init(tabId: 7, title: "Playing video", url: "https://youtube.com/watch?v=example", audible: true)
      var commands: [String] = []
      row.onCommand = { item, command in XCTAssertEqual(item.tabIds, [7]); commands.append(command) }
      row.onActivate = { _ in XCTFail("Muting must not activate a background tab") }
      row.onClose = { _ in XCTFail("Muting must not close the tab") }
      row.layoutSubtreeIfNeeded()
      let audio = try XCTUnwrap(row.subviews.compactMap { $0 as? RadiusNativeTabAudioButton }.first)
      let title = try XCTUnwrap(row.subviews.compactMap { $0 as? RadiusNativeInlineTabTitle }.first)
      let icon = try XCTUnwrap(row.subviews.compactMap { $0 as? RadiusNativeTabFaviconView }.first)
      let silentTitleX = RadiusTabChromeLayoutEngine.layout(bounds: row.bounds,
        variant: groupId == nil ? .normal : .grouped).titleFrame.minX
      XCTAssertLessThan(icon.frame.maxX, audio.frame.minX)
      XCTAssertLessThan(audio.frame.maxX, title.frame.minX)
      XCTAssertTrue(row.hitTest(.init(x: audio.frame.midX, y: audio.frame.midY)) === audio)
      XCTAssertEqual(audio.accessibilityLabel(), "Mute Tab")
      audio.performClick(nil)
      XCTAssertEqual(commands, ["mute"])
      row.tab = .init(tabId: 7, title: "Playing video", url: "https://youtube.com/watch?v=example", muted: true)
      row.layoutSubtreeIfNeeded()
      XCTAssertFalse(audio.isHidden, "A muted tab can still be unmuted when no longer audible")
      XCTAssertEqual(audio.accessibilityLabel(), "Unmute Tab")
      audio.performClick(nil)
      XCTAssertEqual(commands, ["mute", "unmute"])
      row.tab = .init(tabId: 7, title: "Paused video", url: "https://youtube.com/watch?v=example")
      row.layoutSubtreeIfNeeded()
      XCTAssertTrue(audio.isHidden)
      XCTAssertEqual(title.frame.minX, silentTitleX, "Silent tabs reclaim the audio slot")
      audio.performClick(nil)
      XCTAssertEqual(commands.count, 2)
    }
  }

  func testSplitAudioButtonTargetsItsOwnSegment() throws {
    _ = NSApplication.shared
    let segment = RadiusTabSegmentPresentation(id: "cell:9", tabId: 9, title: "Video", active: false,
      loading: false, audible: true, muted: false, favicons: [])
    let other = RadiusTabSegmentPresentation(id: "cell:10", tabId: 10, title: "Other", active: true,
      loading: false, audible: false, muted: false, favicons: [])
    let row = RadiusNativeTabRowView(item: .init(id: "split", kind: .tab, tabIds: [9, 10],
      groupId: nil, title: "Split", active: true, pinned: false, collapsed: false,
      segments: [segment, other], frame: .init(x: 0, y: 0, width: 360, height: 34)))
    row.layoutSubtreeIfNeeded()
    let audio = try XCTUnwrap(row.subviews.flatMap(\.subviews).compactMap { $0 as? RadiusNativeTabAudioButton }
      .first { $0.accessibilityIdentifier() == "radius.native-shell.tab-audio.9" })
    let view = try XCTUnwrap(audio.superview)
    let title = try XCTUnwrap(view.subviews.compactMap { $0 as? RadiusNativeInlineTabTitle }.first)
    var commands: [String] = []
    row.onSplitSegmentCommand = { segment, command in XCTAssertEqual(segment.tabId, 9); commands.append(command) }
    row.onActivateSplitSegment = { _ in XCTFail("Audio control must not activate the split pane") }
    XCTAssertLessThan(audio.frame.maxX, title.frame.minX)
    let point = audio.convert(CGPoint(x: audio.bounds.midX, y: audio.bounds.midY), to: row)
    XCTAssertTrue(row.hitTest(point) === audio)
    audio.performClick(nil)
    XCTAssertEqual(commands, ["mute"])
  }
}
