import AppKit
import QuartzCore

/// Presents a folder opening or closing as a drawer. The folder's surface
/// already eases with the rows below it; its chats stay in place and are
/// clipped to that moving edge while they fade, so no row slides across a chat
/// that is still visible. A collapsed folder keeps its selected chat, which
/// moves toward the folder row: chats above it are clipped at its top edge and
/// chats below it at its bottom edge.
///
/// Presentation only. Frames, membership, selection and hit targets are not
/// changed, and every mask this installs is removed by `clear()`.
@MainActor
final class RadiusSidebarDisclosureClip {
  struct Folder {
    let surface: NSView
    let header: NSView?
    /// The chat a collapsed folder keeps (it is moving, never clipped).
    let anchor: NSView?
    /// Every other row of the folder: chats, spacer, empty-folder row.
    let members: [Member]
  }

  struct Member {
    let row: NSView
    /// Views drawn for the row outside its own subtree (a live row's hover
    /// fill sits beside it, below the shared selection glass). They get the
    /// row's band.
    var companions: [NSView] = []
  }

  private struct Installed {
    weak var view: NSView?
    let mask: CALayer
  }
  private var installed: [ObjectIdentifier: Installed] = [:]

  var isClipping: Bool { !installed.isEmpty }

  /// The part of `row` that may draw, in the surface's coordinates (flipped:
  /// y grows downward). `nil` when the whole row may draw.
  static func visibleBand(of row: CGRect, surface: CGRect, headerBottom: CGFloat?,
                          anchor: CGRect?) -> CGRect? {
    var top = max(surface.minY, headerBottom ?? surface.minY)
    var bottom = surface.maxY
    if let anchor {
      if row.midY < anchor.midY { bottom = min(bottom, anchor.minY) } else { top = max(top, anchor.maxY) }
    }
    let visibleTop = max(row.minY, top), visibleBottom = min(row.maxY, bottom)
    if visibleTop <= row.minY && visibleBottom >= row.maxY { return nil }
    return CGRect(x: row.minX, y: visibleTop, width: row.width, height: max(0, visibleBottom - visibleTop))
  }

  func update(_ folders: [Folder]) {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    var touched = Set<ObjectIdentifier>()
    for folder in folders where folder.surface.superview != nil {
      let surface = folder.surface
      assert(surface.isFlipped, "Folder surfaces are flipped; visibleBand assumes y grows downward")
      func box(_ view: NSView) -> CGRect { view.convert(view.bounds, to: surface) }
      let headerBottom = folder.header.map { box($0).maxY }
      let anchor = folder.anchor.map(box)
      for member in folder.members where member.row.superview != nil && member.row !== folder.anchor {
        guard let band = Self.visibleBand(of: box(member.row), surface: surface.bounds,
          headerBottom: headerBottom, anchor: anchor) else { continue }
        for view in [member.row] + member.companions where view.superview != nil {
          clip(view, to: band, in: surface)
          touched.insert(ObjectIdentifier(view))
        }
      }
    }
    for (id, entry) in installed where !touched.contains(id) {
      if let layer = entry.view?.layer, layer.mask === entry.mask { layer.mask = nil }
      installed.removeValue(forKey: id)
    }
  }

  private func clip(_ view: NSView, to band: CGRect, in surface: NSView) {
    guard let layer = view.layer else { return }
    // Rows can sit outside the surface horizontally (hover insets); only the
    // vertical edges belong to the drawer.
    var local = view.convert(band, from: surface)
    local.origin.x = view.bounds.minX - 64
    local.size.width = view.bounds.width + 128
    let id = ObjectIdentifier(view)
    let mask = installed[id]?.mask ?? CALayer()
    mask.backgroundColor = NSColor.black.cgColor
    mask.frame = view.convertToLayer(local)
    if layer.mask !== mask { layer.mask = mask }
    installed[id] = Installed(view: view, mask: mask)
  }

  func clear() {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    for entry in installed.values {
      if let layer = entry.view?.layer, layer.mask === entry.mask { layer.mask = nil }
    }
    installed.removeAll()
  }
}
