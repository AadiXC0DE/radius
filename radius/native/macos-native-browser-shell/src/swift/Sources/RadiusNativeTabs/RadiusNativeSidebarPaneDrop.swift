import AppKit
import RadiusPaneKit

/// Immutable semantic placement. Geometry is not part of placement identity.
struct RadiusNativeSidebarPaneDrop: Equatable {
  let source: Int
  let target: Int
  let zone: PaneDropZone
  let presentationRevision: Int
  let layoutRevision: Int
  let indicator: CGRect
  var newTabSplit: RadiusNativeSingletonSplit? = nil
  static func == (a: Self, b: Self) -> Bool {
    a.source == b.source && a.target == b.target && a.zone == b.zone
      && a.presentationRevision == b.presentationRevision && a.layoutRevision == b.layoutRevision
      && a.newTabSplit == b.newTabSplit
  }
}

/// Frozen committed geometry; projected frames never feed the next hit test.
struct RadiusNativeSidebarPanePlacement {
  let state: RadiusNativeBrowserShellState
  let slot: RadiusNativeTabSlot
  let bounds: CGRect
  let frames: [String: CGRect]
  let source: Int
  private(set) var previous: RadiusNativeSidebarPaneDrop?

  @MainActor mutating func resolve(_ point: CGPoint) -> RadiusNativeSidebarPaneDrop? {
    guard let sourceTab = state.tabs.first(where: { $0.tabId == source }),
      let projection = try? RadiusNativePaneKitAdapter.project(slot: slot,
        revision: UInt64(max(0, state.nativeLayoutRevision)), focusedCellID: nil) else { return nil }
    let sourceID = projection.tabIDsByPaneID.first { $0.value == source }?.key ?? "sidebar-source-\(source)"
    if case .pane = projection.snapshot.root, projection.tabIDsByPaneID[sourceID] == source {
      guard state.nativeSplitControlEnabled,
        let split = RadiusNativeSingletonSplit.resolve(source: source, projection: projection,
          bounds: bounds, point: point, previous: previous?.newTabSplit) else { previous = nil; return nil }
      let drop = RadiusNativeSidebarPaneDrop(source: source, target: source,
        zone: split.zone, presentationRevision: state.nativeRevision,
        layoutRevision: state.nativeLayoutRevision, indicator: split.sourceFrame, newTabSplit: split)
      previous = drop
      return drop
    }
    let oldTarget = previous.flatMap { drop in
      projection.tabIDsByPaneID.first { $0.value == drop.target }.map {
        PaneDropTarget(paneID: $0.key, zone: drop.zone, indicator: drop.indicator)
      }
    }
    guard let hit = PaneDragSession.resolveTarget(at: point,
      geometry: .init(frames: frames, order: projection.snapshot.root.paneIDs),
      excluding: sourceID, previous: oldTarget, allowsCenter: false),
      let target = projection.tabIDsByPaneID[hit.paneID],
      let targetTab = state.tabs.first(where: { $0.tabId == target }),
      sourceTab.pinned == targetTab.pinned,
      state.tabGroups.first(where: { $0.tabIds.contains(source) })?.id
        == state.tabGroups.first(where: { $0.tabIds.contains(target) })?.id else {
      previous = nil; return nil
    }
    let targetID = hit.paneID, zone = hit.zone
    do {
      let preview: PaneSnapshot
      if projection.snapshot.root.paneIDs.contains(sourceID) {
        preview = try PanePreview.project(.init(layoutID: slot.id, expectedRevision: projection.snapshot.revision,
          sourceID: sourceID, targetID: targetID, zone: zone), in: projection.snapshot)
      } else {
        guard zone == .center || frames.count < 16 else { previous = nil; return nil }
        preview = try PanePreview.inserting(sourceID, beside: targetID, zone: zone, in: projection.snapshot)
      }
      let projected = try RadiusNativePaneDragPresenter.previewFrames(preview, in: bounds)
      guard let indicator = projected[sourceID] else { previous = nil; return nil }
      let drop = RadiusNativeSidebarPaneDrop(source: source, target: target, zone: zone,
        presentationRevision: state.nativeRevision, layoutRevision: state.nativeLayoutRevision, indicator: indicator)
      previous = drop
      return drop
    } catch { previous = nil; return nil }
  }
}

/// Same rounded, theme-colored placement cue as pane rearrangement. It owns
/// no content or input; the floating card remains the sole dragged artifact.
final class RadiusNativeSidebarPaneCue: NSView {
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override var isFlipped: Bool { true }
  func show(_ drop: RadiusNativeSidebarPaneDrop?, in root: NSView, accent: NSColor) {
    guard let drop else { removeFromSuperview(); return }
    wantsLayer = true
    layer?.cornerRadius = RadiusNativePageCorners.radius
    layer?.backgroundColor = accent.withAlphaComponent(0.16).cgColor
    layer?.borderColor = accent.cgColor; layer?.borderWidth = 1
    frame = drop.indicator
    identifier = NSUserInterfaceItemIdentifier("radius.sidebar-pane-drop")
    setAccessibilityIdentifier("radius.sidebar-pane-drop")
    setAccessibilityHidden(true)
    if superview !== root { root.addSubview(self, positioned: .above, relativeTo: nil) }
    layer?.zPosition = 10000
  }
}
