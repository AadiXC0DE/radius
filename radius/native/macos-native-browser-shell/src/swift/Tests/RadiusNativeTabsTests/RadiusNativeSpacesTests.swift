import AppKit
import Testing
@testable import RadiusNativeTabs

@Suite("Profile Spaces")
struct RadiusNativeSpacesTests {
  @Test func oneStableDotPerSpaceExceptSingleton() {
    for count in [0, 1, 2, 3, 4, 20, 100] {
      #expect(RadiusNativeSpacesLayout.dotCount(count) == (count < 2 ? 0 : count))
    }
  }

  @Test func identityAndProtocolRoundTrip() throws {
    let spaces = [RadiusNativeSpace(id: "work", name: "Work", color: "#7788aa", active: true)]
    let state = RadiusNativeBrowserShellState(shellId: "spaces", spaces: spaces)
    let decoded = try JSONDecoder().decode(RadiusNativeBrowserShellState.self, from: JSONEncoder().encode(state))
    #expect(decoded.spaces == spaces)
    let normalized = RadiusNativeSpace.normalized(spaces + spaces + [.init(id: "", name: "", color: "", active: false)])
    #expect(normalized == spaces)
    #expect(RadiusNativeShellIntent.selectSpace(profileId: "work").targetTabId == nil)
  }

  @Test @MainActor func nativeDotsDispatchAndStayInsideTheirLane() {
    let view = RadiusNativeSpacesView(frame: CGRect(x: 0, y: 0, width: 86, height: 32))
    let spaces = (0..<5).map { RadiusNativeSpace(id: "s\($0)", name: "Space \($0)", color: "#7788aa", active: $0 == 2) }
    var selected: String?
    var managed = 0
    view.onSelect = { selected = $0 }
    view.onManage = { managed += 1 }
    view.update(spaces: spaces, dark: true)
    view.layoutSubtreeIfNeeded()
    let buttons = (view.accessibilityChildren() ?? []).compactMap { $0 as? RadiusNativeSpaceButton }
    #expect(buttons.count == 5)
    for button in buttons {
      #expect(button.superview!.bounds.contains(button.frame))
      #expect(button.frame.height == 32 && button.frame.width == 24)
      #expect(button.accessibilityLabel() == button.space?.name)
    }
    buttons.first(where: { $0.space?.id == "s3" })?.performClick(nil)
    #expect(selected == "s3")
    let active = buttons.first(where: { $0.space?.active == true })!
    active.performClick(nil)
    #expect(managed == 1)
    #expect(view.menuAnchorView === active)
    #expect(active.accessibilityPerformShowMenu())
    #expect(managed == 2)
    view.update(spaces: Array(spaces.prefix(1)), dark: false)
    view.layoutSubtreeIfNeeded()
    #expect(view.isHidden)
    #expect((view.accessibilityChildren() ?? []).isEmpty)
  }

  @Test @MainActor func symmetricFooterAndUniformDotSpacing() {
    for width: CGFloat in [180, 220, 260, 320, 600] {
      let footer = RadiusNativeSpacesLayout.footer(width: width, height: 700)
      #expect(footer.spaces.midX == width / 2)
      #expect(footer.downloads.minX == width - footer.search.maxX)
      #expect(footer.downloads.maxX == footer.spaces.minX)
      #expect(footer.spaces.maxX == footer.search.minX)
      #expect(footer.downloads.midY == footer.spaces.midY && footer.spaces.midY == footer.search.midY)
      #expect(700 - footer.spaces.maxY == 8)
      for count in [1, 2, 3, 7] {
        let view = RadiusNativeSpacesView(frame: footer.spaces)
        view.update(spaces: (0..<count).map {
          .init(id: "s\($0)", name: "Space \($0)", color: "#7788aa", active: $0 == 0)
        }, dark: false)
        view.layoutSubtreeIfNeeded()
        let buttons = (view.accessibilityChildren() ?? []).compactMap { $0 as? RadiusNativeSpaceButton }.sorted { $0.frame.minX < $1.frame.minX }
        #expect(buttons.count == RadiusNativeSpacesLayout.dotCount(count))
        if count == 1 { #expect(view.isHidden); continue }
        #expect((buttons.first!.frame.midX + buttons.last!.frame.midX) / 2 == max(view.bounds.width, CGFloat(count) * 24) / 2)
        for pair in zip(buttons, buttons.dropFirst()) {
          #expect(pair.1.frame.midX - pair.0.frame.midX == 24)
          #expect(!pair.0.frame.intersects(pair.1.frame))
        }
      }
    }
  }

  @Test @MainActor func switchingNeverChangesDotIdentitiesOrPositions() {
    for count in [2, 3, 4, 8, 100] {
      let view = RadiusNativeSpacesView(frame: .init(x: 0, y: 0, width: 88, height: 32))
      let values = (0..<count).map { RadiusNativeSpace(id: "s\($0)", name: "Space \($0)", color: "#7788aa", active: $0 == 0) }
      view.update(spaces: values, dark: false); view.layoutSubtreeIfNeeded()
      let initial = (view.accessibilityChildren() ?? []).compactMap { $0 as? RadiusNativeSpaceButton }
      let frames = initial.map(\.frame)
      for selected in 0..<count {
        view.update(spaces: values.map { .init(id: $0.id, name: $0.name, color: $0.color, active: $0.id == "s\(selected)") }, dark: false)
        view.layoutSubtreeIfNeeded()
        let current = (view.accessibilityChildren() ?? []).compactMap { $0 as? RadiusNativeSpaceButton }
        #expect(current.count == count)
        #expect(current.map(\.frame) == frames)
        #expect(zip(initial, current).allSatisfy { $0 === $1 })
        #expect(current.filter { $0.isAccessibilitySelected() }.count == 1)
      }
    }
  }

  @Test @MainActor func fillOnlyHoverIsDarkerWithoutChangingGeometryOrAddingChrome() throws {
    for dark in [false, true] {
      for selected in [false, true] {
        let button = RadiusNativeSpaceButton(frame: .init(x: 0, y: 0, width: 24, height: 32))
        button.configure(.init(id: "work", name: "Work", color: "#7AAEF2", active: selected), dark: dark)
        button.layoutSubtreeIfNeeded()
        let restingFill = try #require(button.dot.backgroundColor)
        let before = try #require(NSColor(cgColor: restingFill)?.usingColorSpace(.deviceRGB))
        let frame = button.dot.frame
        #expect(frame.width == (selected ? 8 : 6))
        #expect(frame.midX == 12 && frame.midY == 16)
        #expect(button.focusRingType == .none)
        #expect(button.dot.borderWidth == 0 && button.layer?.borderWidth == 0)
        #expect(button.layer?.sublayers?.count == 1)
        #expect((button.layer?.backgroundColor?.alpha ?? 0) == 0)
        let event = try #require(NSEvent.enterExitEvent(with: .mouseEntered, location: .zero, modifierFlags: [],
          timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, trackingNumber: 0, userData: nil))
        button.mouseEntered(with: event)
        let hoveredFill = try #require(button.dot.backgroundColor)
        let hovered = try #require(NSColor(cgColor: hoveredFill)?.usingColorSpace(.deviceRGB))
        #expect(hovered.redComponent < before.redComponent)
        #expect(hovered.greenComponent < before.greenComponent)
        #expect(hovered.blueComponent < before.blueComponent)
        #expect(button.dot.frame == frame)
        #expect((button.layer?.backgroundColor?.alpha ?? 0) == 0)
        #expect(button.dot.borderWidth == 0 && button.layer?.borderWidth == 0)
        button.mouseExited(with: event)
        #expect(button.dot.backgroundColor == restingFill)
        if !selected {
          // Changing an inactive Space's theme must not color its dot.
          let original = button.dot.backgroundColor
          button.configure(.init(id: "work", name: "Work", color: "#e25680", active: false), dark: dark)
          #expect(button.dot.backgroundColor == original)
        }
      }
    }
  }
}
