import AppKit

/// Text keeps its own display-resolution backing instead of being flattened
/// into a surrounding animated/masked surface. Align boxes, not glyph advances:
/// AppKit/CoreText still own shaping, kerning, antialiasing and field editing.
@MainActor
enum RadiusNativeTextRendering {
  static func configure(_ view: NSView) {
    view.wantsLayer = true
    view.layerContentsRedrawPolicy = .duringViewResize
    view.layerContentsPlacement = .topLeft
    refreshBacking(view)
  }

  static func refreshBacking(_ view: NSView) {
    let scale = view.window?.backingScaleFactor ?? 1
    CATransaction.begin(); CATransaction.setDisableActions(true)
    view.layer?.contentsScale = scale
    view.layer?.shouldRasterize = false
    CATransaction.commit()
    view.needsDisplay = true
  }

  static func alignedFrame(_ frame: CGRect, in parent: NSView?) -> CGRect {
    guard let parent, parent.window != nil, frame.width > 0, frame.height > 0,
      frame.minX.isFinite, frame.minY.isFinite, frame.width.isFinite, frame.height.isFinite else { return frame }
    return parent.backingAlignedRect(frame, options: .alignAllEdgesNearest)
  }

  static func alignedPoint(_ point: CGPoint, in view: NSView) -> CGPoint {
    let backing = view.convertToBacking(CGRect(origin: point, size: .zero))
    return view.convertFromBacking(CGRect(x: backing.minX.rounded(), y: backing.minY.rounded(),
      width: 0, height: 0)).origin
  }
}

@MainActor
class RadiusNativeTextField: NSTextField {
  private var requestedFrame: CGRect?
  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    RadiusNativeTextRendering.configure(self)
  }
  required init?(coder: NSCoder) {
    super.init(coder: coder)
    RadiusNativeTextRendering.configure(self)
  }
  override var frame: NSRect {
    get { super.frame }
    set {
      requestedFrame = newValue
      super.frame = RadiusNativeTextRendering.alignedFrame(newValue, in: superview)
    }
  }
  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    refreshTextBacking()
  }
  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    refreshTextBacking()
  }
  private func refreshTextBacking() {
    super.frame = RadiusNativeTextRendering.alignedFrame(requestedFrame ?? frame, in: superview)
    RadiusNativeTextRendering.refreshBacking(self)
  }
}

/// Equivalent backing policy for the cell-free sidebar/group labels.
@MainActor
class RadiusNativeTextView: NSView {
  private var requestedFrame: CGRect?
  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    RadiusNativeTextRendering.configure(self)
  }
  required init?(coder: NSCoder) {
    super.init(coder: coder)
    RadiusNativeTextRendering.configure(self)
  }
  override var frame: NSRect {
    get { super.frame }
    set {
      requestedFrame = newValue
      super.frame = RadiusNativeTextRendering.alignedFrame(newValue, in: superview)
    }
  }
  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    refreshTextBacking()
  }
  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    refreshTextBacking()
  }
  private func refreshTextBacking() {
    super.frame = RadiusNativeTextRendering.alignedFrame(requestedFrame ?? frame, in: superview)
    RadiusNativeTextRendering.refreshBacking(self)
  }
}
