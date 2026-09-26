import AppKit
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeRowConfigurationTests: XCTestCase {
  func testTabTitlesUseThirteenPointsWithoutChangingRowGeometry() async {
    await MainActor.run {
      @MainActor
      func labels(in view: NSView) -> [RadiusNativeTabLabel] {
        view.subviews.flatMap { child in
          (child as? RadiusNativeTabLabel).map { [$0] } ?? labels(in: child)
        }
      }
      XCTAssertEqual(RadiusNativeTabLabel().font.pointSize, 13)
      for dark in [false, true] {
        for active in [false, true] {
          for grouped in [false, true] {
            for split in [false, true] {
              let segments: [RadiusTabSegmentPresentation] = split ? [
                .init(id: "cell:1", tabId: 1, title: "New Chat", active: active,
                  loading: false, audible: false, muted: false, favicons: []),
                .init(id: "cell:2", tabId: 2, title: "Home", active: !active,
                  loading: false, audible: false, muted: false, favicons: [])
              ] : []
              let item = RadiusTabPresentationItem(id: "tab:1", kind: .tab,
                tabIds: split ? [1, 2] : [1], groupId: grouped ? "group" : nil,
                title: "New Chat", active: active, pinned: false, collapsed: false,
                segments: segments, frame: .init(x: 8, y: 8, width: 300, height: 34))
              // Drag previews instantiate this same native row class.
              for presentation in [item, RadiusTabDragPresentationBuilder.make(source: item).ghostItem] {
                let row = RadiusNativeTabRowView(item: presentation)
                apply(row, item: presentation, dark: dark)
                row.layoutSubtreeIfNeeded()
                let titles = labels(in: row).filter { !$0.isHiddenOrHasHiddenAncestor }
                XCTAssertEqual(titles.count, split ? 2 : 1)
                for title in titles {
                  XCTAssertEqual(title.font, .systemFont(ofSize: 13, weight: .regular))
                  XCTAssertEqual(title.lineHeight, 18)
                  XCTAssertEqual(title.frame.midY, 17)
                  XCTAssertGreaterThan(title.frame.width, 0)
                }
                XCTAssertEqual(row.frame.height, 34)
                XCTAssertEqual(row.frame.width, 300)
              }
            }
          }
        }
      }
    }
  }

  private func item(title: String = "One", active: Bool = false) -> RadiusTabPresentationItem {
    .init(id: "tab:1", kind: .tab, tabIds: [1], groupId: nil, title: title,
          active: active, pinned: false, collapsed: false,
          frame: CGRect(x: 8, y: 8, width: 210, height: 34))
  }

  @MainActor
  private func apply(_ row: RadiusNativeTabRowView, item: RadiusTabPresentationItem, dark: Bool = false, loading: Bool = false) {
    row.applyPresentation(
      item: item,
      tab: .init(tabId: 1, title: item.title, active: item.active, loading: loading),
      group: nil, accentColor: .systemBlue, dark: dark,
      metrics: .radiusDefaults, visualStyle: .radiusDefaults, motion: .radiusDefaults
    )
  }

  func testChangedInputsRenderOnceAndUnchangedInputsDoNoPresentationWork() async {
    await MainActor.run {
      let row = RadiusNativeTabRowView(item: item())
      let before = row.debugPresentationUpdateCount
      apply(row, item: item(title: "Updated", active: true), dark: true, loading: true)
      XCTAssertEqual(row.debugPresentationUpdateCount, before + 1)
      XCTAssertEqual(row.accessibilityLabel(), "Updated")
      XCTAssertTrue(row.isAccessibilitySelected())
      XCTAssertTrue(row.subviews.compactMap { $0 as? RadiusNativeTabLabel }.contains { $0.stringValue == "Updated" })
      // UI-01 removed the trailing spinner; loading remains model state and
      // must not replace the close control with unrelated progress chrome.
      XCTAssertEqual(row.tab?.loading, true)
      XCTAssertTrue(row.subviews.compactMap { $0 as? NSProgressIndicator }.isEmpty)
      for _ in 0..<100 {
        apply(row, item: item(title: "Updated", active: true), dark: true, loading: true)
      }
      XCTAssertEqual(row.debugPresentationUpdateCount, before + 1)
      apply(row, item: item(title: "Updated", active: true), dark: true, loading: false)
      XCTAssertEqual(row.debugPresentationUpdateCount, before + 2)
      XCTAssertTrue(row.subviews.compactMap { $0 as? NSProgressIndicator }.allSatisfy(\.isHidden))
    }
  }

  func testIndividualChangesAndHoverRemainImmediate() async {
    await MainActor.run {
      let row = RadiusNativeTabRowView(item: item())
      apply(row, item: item())
      let before = row.debugPresentationUpdateCount
      row.dark = true
      XCTAssertEqual(row.debugPresentationUpdateCount, before + 1)
      row.dark = true
      XCTAssertEqual(row.debugPresentationUpdateCount, before + 1)
      row.item = item(title: "Renamed")
      XCTAssertEqual(row.debugPresentationUpdateCount, before + 2)
      XCTAssertTrue(row.subviews.compactMap { $0 as? RadiusNativeTabLabel }.contains { $0.stringValue == "Renamed" })
      row.mouseEntered(with: NSEvent())
      XCTAssertEqual(row.debugPresentationUpdateCount, before + 3)
      XCTAssertTrue(row.subviews.compactMap { $0 as? NSButton }.contains { !$0.isHidden })
      row.mouseExited(with: NSEvent())
      XCTAssertEqual(row.debugPresentationUpdateCount, before + 4)
      XCTAssertTrue(row.subviews.compactMap { $0 as? NSButton }.allSatisfy(\.isHidden))
    }
  }

  func testConfigurationIsPerViewAndDoesNotSuppressOtherRows() async {
    await MainActor.run {
      let first = RadiusNativeTabRowView(item: item())
      let second = RadiusNativeTabRowView(item: item())
      apply(first, item: item(title: "Changed"))
      let firstCount = first.debugPresentationUpdateCount
      let secondCount = second.debugPresentationUpdateCount
      apply(first, item: item(title: "Changed"))
      apply(second, item: item(title: "Changed"))
      XCTAssertEqual(first.debugPresentationUpdateCount, firstCount)
      XCTAssertEqual(second.debugPresentationUpdateCount, secondCount + 1)
    }
  }

  func testPointerOnlyGhostMovementDoesNotRebuildContentOrAccessibility() async {
    await MainActor.run {
      let logicalItem = item(title: "Dragged")
      let row = RadiusNativeTabRowView(item: logicalItem)
      apply(row, item: logicalItem)
      let before = row.debugPresentationUpdateCount
      for sample in 0..<1_000 {
        apply(row, item: logicalItem)
        row.frame = logicalItem.frame.offsetBy(dx: CGFloat(sample), dy: CGFloat(sample % 20))
      }
      XCTAssertEqual(row.debugPresentationUpdateCount, before)
      XCTAssertEqual(row.frame.minX, logicalItem.frame.minX + 999)
      XCTAssertEqual(row.accessibilityLabel(), "Dragged")
    }
  }

  func testSiblingDisplacementDoesNotRebuildTextIconsOrAccessibility() async {
    await MainActor.run {
      let row = RadiusNativeTabRowView(item: item())
      apply(row, item: item())
      let before = row.debugPresentationUpdateCount
      for sample in 0..<1_000 {
        let moved = RadiusTabPresentationItem(id: "tab:1", kind: .tab, tabIds: [1],
          groupId: nil, title: "One", active: false, pinned: false, collapsed: false,
          frame: item().frame.offsetBy(dx: 0, dy: CGFloat(sample)))
        apply(row, item: moved)
        row.frame = moved.frame
      }
      XCTAssertEqual(row.debugPresentationUpdateCount, before)
      XCTAssertEqual(row.item.frame.minY, 1_007)
      apply(row, item: item(title: "Actually renamed"))
      XCTAssertEqual(row.debugPresentationUpdateCount, before + 1)
      XCTAssertEqual(row.accessibilityLabel(), "Actually renamed")
    }
  }

  func testRowLayoutReusesItsTitleFadeLayer() async {
    await MainActor.run {
      let row = RadiusNativeTabRowView(item: item())
      apply(row, item: item())
      row.layout()
      let label = row.subviews.compactMap { $0 as? RadiusNativeTabLabel }.first!
      let mask = label.layer!.mask!
      for sample in 0..<100 {
        row.frame.origin.y = CGFloat(sample)
        row.layout()
      }
      XCTAssertTrue(label.layer?.mask === mask)
      row.frame.size.width = 260
      row.layout()
      XCTAssertTrue(label.layer?.mask === mask)
      XCTAssertEqual(mask.frame, label.bounds)
      row.mouseEntered(with: NSEvent())
      XCTAssertTrue(label.layer?.mask === mask)
    }
  }
}
