import AppKit

enum RadiusNativePopoverPlacement {
  /// NSPopover interprets the edge in its anchor view's coordinate system.
  /// Browser toolbar anchors are flipped: their maxY edge faces the page.
  static func pageEdge(anchorIsFlipped: Bool) -> NSRectEdge {
    anchorIsFlipped ? .maxY : .minY
  }
}
