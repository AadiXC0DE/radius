import CoreGraphics
import Foundation

public struct RadiusNativeTearOutTargetSlot: Codable, Equatable, Sendable {
  public let tabId: Int
  public let tabIds: [Int]
  public let rect: RadiusNativeBrowserGeometryRect

  public init(tabId: Int, tabIds: [Int], rect: CGRect) {
    self.tabId = tabId
    self.tabIds = tabIds
    self.rect = RadiusNativeBrowserGeometryRect(rect)
  }
}

public struct RadiusNativeTearOutTargetLayout: Codable, Equatable, Sendable {
  public let orientation: String
  public let tabBarRect: RadiusNativeBrowserGeometryRect
  public let slots: [RadiusNativeTearOutTargetSlot]

  public init(tabBarRect: CGRect, slots: [RadiusNativeTearOutTargetSlot]) {
    orientation = "vertical"
    self.tabBarRect = RadiusNativeBrowserGeometryRect(tabBarRect)
    self.slots = slots
  }
}

public enum RadiusNativeTearOutTargetAction: String, Codable, Sendable {
  case enter
  case update
  case leave
  case commit
}

public struct RadiusNativeTearOutTargetTab: Codable, Equatable, Sendable {
  public let active: Bool
  public let favicon: String?
  public let tabId: Int
  public let title: String
  public let url: String
}

public struct RadiusNativeTearOutTargetGroupTab: Codable, Equatable, Sendable {
  public let tabId: Int
}

public struct RadiusNativeTearOutTargetGroup: Codable, Equatable, Sendable {
  public let name: String
  public let tabs: [RadiusNativeTearOutTargetGroupTab]
}

public struct RadiusNativeTearOutTargetEvent: Codable, Equatable, Sendable {
  public let action: RadiusNativeTearOutTargetAction
  public let previewSessionId: String
  public let insertionIndex: Int?
  public let slotSizePx: Double?
  public let cursorScreenX: Double?
  public let cursorScreenY: Double?
  public let orientation: String?
  public let tab: RadiusNativeTearOutTargetTab?
  public let group: RadiusNativeTearOutTargetGroup?
}

public struct RadiusNativeTearOutTargetPreview: Equatable, Sendable {
  public let previewSessionId: String
  public let insertionIndex: Int
  public let slotSize: CGFloat
  public let cursorScreenY: CGFloat
  public let tab: RadiusNativeTearOutTargetTab?
  public let group: RadiusNativeTearOutTargetGroup?

  public init?(event: RadiusNativeTearOutTargetEvent) {
    guard event.action == .enter,
      !event.previewSessionId.isEmpty,
      event.orientation == "vertical",
      let insertionIndex = event.insertionIndex,
      insertionIndex >= 0,
      let slotSizePx = event.slotSizePx,
      slotSizePx.isFinite,
      slotSizePx > 0,
      let cursorScreenY = event.cursorScreenY,
      cursorScreenY.isFinite,
      event.tab != nil || event.group?.tabs.isEmpty == false
    else { return nil }
    previewSessionId = event.previewSessionId
    self.insertionIndex = insertionIndex
    slotSize = CGFloat(slotSizePx)
    self.cursorScreenY = CGFloat(cursorScreenY)
    tab = event.tab
    group = event.group
  }

  public func updating(with event: RadiusNativeTearOutTargetEvent) -> Self? {
    guard event.action == .update,
      event.previewSessionId == previewSessionId,
      event.orientation == nil || event.orientation == "vertical",
      let insertionIndex = event.insertionIndex,
      insertionIndex >= 0,
      let slotSizePx = event.slotSizePx,
      slotSizePx.isFinite,
      slotSizePx > 0,
      let cursorScreenY = event.cursorScreenY,
      cursorScreenY.isFinite
    else { return nil }
    return Self(
      previewSessionId: previewSessionId,
      insertionIndex: insertionIndex,
      slotSize: CGFloat(slotSizePx),
      cursorScreenY: CGFloat(cursorScreenY),
      tab: tab,
      group: group
    )
  }

  private init(
    previewSessionId: String,
    insertionIndex: Int,
    slotSize: CGFloat,
    cursorScreenY: CGFloat,
    tab: RadiusNativeTearOutTargetTab?,
    group: RadiusNativeTearOutTargetGroup?
  ) {
    self.previewSessionId = previewSessionId
    self.insertionIndex = insertionIndex
    self.slotSize = slotSize
    self.cursorScreenY = cursorScreenY
    self.tab = tab
    self.group = group
  }

  public var displayTabId: Int {
    tab?.tabId ?? group?.tabs.first?.tabId ?? Int.min
  }

  public var displayTitle: String {
    if let group { return "\(group.name) (\(group.tabs.count))" }
    return tab?.title ?? "New Tab"
  }

  public var displayFavicon: String? {
    group == nil ? tab?.favicon : nil
  }
}

public struct RadiusNativeTearOutTargetRow: Equatable, Sendable {
  public let id: String
  public let frame: CGRect

  public init(id: String, frame: CGRect) {
    self.id = id
    self.frame = frame
  }
}

public struct RadiusNativeTearOutTargetProjection: Equatable, Sendable {
  public let ghostFrame: CGRect
  public let rowFrames: [String: CGRect]
  public let gap: CGFloat
  public let insertionY: CGFloat
  /// The accepted slot, independent of the pointer-following preview offset.
  public var landingFrame: CGRect {
    CGRect(x: ghostFrame.minX, y: insertionY, width: ghostFrame.width, height: ghostFrame.height)
  }
}

public enum RadiusNativeTearOutTargetProjectionEngine {
  public static func project(
    slots: [RadiusNativeTearOutTargetRow],
    rows: [RadiusNativeTearOutTargetRow],
    insertionIndex: Int,
    slotSize: CGFloat,
    rowSpacing: CGFloat,
    pointerY: CGFloat,
    fallbackFrame: CGRect
  ) -> RadiusNativeTearOutTargetProjection {
    let clampedIndex = min(slots.count, max(0, insertionIndex))
    let resolvedSlotSize = max(1, slotSize)
    let gap = resolvedSlotSize + max(0, rowSpacing)
    let anchorFrame: CGRect = {
      if slots.indices.contains(clampedIndex) { return slots[clampedIndex].frame }
      if let last = slots.last {
        return CGRect(
          x: last.frame.minX,
          y: last.frame.maxY + max(0, rowSpacing),
          width: last.frame.width,
          height: resolvedSlotSize
        )
      }
      return CGRect(
        x: fallbackFrame.minX,
        y: fallbackFrame.minY,
        width: fallbackFrame.width,
        height: resolvedSlotSize
      )
    }()
    let rowFrames = Dictionary(uniqueKeysWithValues: rows.map { row in
      (
        row.id,
        row.frame.minY >= anchorFrame.minY
          ? row.frame.offsetBy(dx: 0, dy: gap)
          : row.frame
      )
    })
    return RadiusNativeTearOutTargetProjection(
      ghostFrame: CGRect(
        x: anchorFrame.minX,
        y: pointerY - (resolvedSlotSize / 2),
        width: anchorFrame.width,
        height: resolvedSlotSize
      ),
      rowFrames: rowFrames,
      gap: gap,
      insertionY: anchorFrame.minY
    )
  }
}
