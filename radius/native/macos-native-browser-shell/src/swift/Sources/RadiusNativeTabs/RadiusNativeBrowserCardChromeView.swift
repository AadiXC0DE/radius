import AppKit
import QuartzCore

/// A passive host-owned paint surface, not a browser content container. The
/// global mask excludes hosted content; no guest view/layer is changed here.
final class RadiusNativeBrowserCardChromeView: NSView {
  private var current: RadiusNativeBrowserCardChromePlan?
  private var cards: [String: RadiusNativeBrowserCardLayerGroup] = [:]
  private let contentExclusionMask = CAShapeLayer()
  private let focusContainer = CALayer()
  private let focusOuter = CAShapeLayer()

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true; layer?.mask = contentExclusionMask
    contentExclusionMask.fillColor = NSColor.black.cgColor
    focusOuter.fillRule = .evenOdd
    focusContainer.addSublayer(focusOuter)
    layer?.addSublayer(focusContainer)
    isHidden = true; setAccessibilityElement(false); setAccessibilityHidden(true)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func accessibilityChildren() -> [Any]? { [] }

  func update(_ plan: RadiusNativeBrowserCardChromePlan?, force: Bool = false) {
    guard force || current != plan else { return }
    current = plan
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    guard let plan else {
      for group in cards.values { group.layer.removeFromSuperlayer() }
      cards.removeAll(); focusContainer.isHidden = true; isHidden = true
      return
    }
    let scale = window?.backingScaleFactor ?? 2
    isHidden = false
    let mask = CGMutablePath(); mask.addRects(plan.paintRegions)
    contentExclusionMask.frame = bounds; contentExclusionMask.path = mask
    contentExclusionMask.contentsScale = scale
    let keys = Set(plan.cards.map(\.key))
    for key in cards.keys.filter({ !keys.contains($0) }) { cards.removeValue(forKey: key)?.layer.removeFromSuperlayer() }
    for (index, card) in plan.cards.enumerated() {
      let group = cards[card.key] ?? RadiusNativeBrowserCardLayerGroup()
      if cards[card.key] == nil { cards[card.key] = group; layer?.addSublayer(group.layer) }
      group.layer.zPosition = CGFloat(index)
      group.update(card, bounds: bounds, outerFrame: plan.frame, scale: scale)
    }
    focusContainer.frame = bounds; focusContainer.zPosition = CGFloat(plan.cards.count)
    focusContainer.isHidden = plan.focusRing == nil
    // The parent content-exclusion mask already protects the sidebar, chat and
    // guest pixels. A second clip at the old shared card frame cuts off the
    // outline when split panes use the more compact outer margins.
    focusOuter.frame = bounds; focusOuter.contentsScale = scale
    if let focus = plan.focusRing {
      focusOuter.path = focus.path
      focusOuter.fillColor = focus.accent.chromeCGColor
    }
  }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties(); refreshBacking()
  }
  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow(); refreshBacking()
  }

  private func refreshBacking() {
    // Backing changes refresh raster geometry, not native presentation authority.
    // A pending/rejected viewport update may have hidden the last accepted plan.
    let wasHidden = isHidden
    update(current, force: true)
    isHidden = wasHidden
  }
}

@MainActor
private final class RadiusNativeBrowserCardLayerGroup {
  let layer = CALayer()
  private let outerClip = CAShapeLayer()
  private let body = CALayer()
  private let bodyClip = CAShapeLayer()
  private let fill = CAShapeLayer()
  private let border = CAShapeLayer()
  private let header = CALayer()
  private let headerClip = CAShapeLayer()
  private let headerFill = CAShapeLayer()
  private let topEdge = CAShapeLayer()
  private let bottomEdge = CAShapeLayer()
  private let separator = CAShapeLayer()
  private var shadows: [CALayer] = []
  private var current: RadiusNativeBrowserCardPaint?
  private var currentBounds: CGRect?
  private var currentOuter: CGRect?
  private var currentScale: CGFloat?

  init() {
    for mask in [outerClip, bodyClip, headerClip] { mask.fillColor = NSColor.black.cgColor }
    body.mask = bodyClip; header.mask = headerClip
    body.addSublayer(fill); body.addSublayer(header); body.addSublayer(separator); body.addSublayer(border)
    header.addSublayer(headerFill); header.addSublayer(topEdge); header.addSublayer(bottomEdge)
    topEdge.fillRule = .evenOdd; bottomEdge.fillRule = .evenOdd
    border.fillColor = nil; layer.addSublayer(body)
  }

  func update(_ card: RadiusNativeBrowserCardPaint, bounds: CGRect, outerFrame: CGRect, scale: CGFloat) {
    guard current != card || currentBounds != bounds || currentOuter != outerFrame || currentScale != scale else { return }
    current = card; currentBounds = bounds; currentOuter = outerFrame; currentScale = scale
    layer.frame = bounds; body.frame = bounds; header.frame = bounds
    for shape in [outerClip, bodyClip, fill, border, headerClip, headerFill, topEdge, bottomEdge, separator] {
      shape.frame = bounds; shape.contentsScale = scale
    }
    outerClip.path = RadiusNativeBrowserCardPath.rounded(outerFrame, radius: RadiusNativePageCorners.radius)
    layer.mask = card.clipToFrame ? outerClip : nil
    let path = RadiusNativeBrowserCardPath.rounded(card.frame, radius: card.radius)
    bodyClip.path = path; fill.path = path; fill.fillColor = card.fill.chromeCGColor
    border.isHidden = card.borderWidth <= 0 || card.border.alpha == 0
    border.path = RadiusNativeBrowserCardPath.rounded(card.frame.insetBy(dx: card.borderWidth/2, dy: card.borderWidth/2), radius: card.radius-card.borderWidth/2)
    border.lineWidth = card.borderWidth; border.strokeColor = card.border.chromeCGColor
    header.isHidden = card.header == nil
    separator.isHidden = card.separator == nil
    if let rect = card.separator { separator.path = CGPath(rect: rect, transform: nil); separator.fillColor = card.separatorColor.chromeCGColor }
    if let rect = card.header {
      let headerRadius = max(0, card.radius-card.borderWidth)
      let headerPath = RadiusNativeBrowserCardPath.topRounded(rect, radius: headerRadius)
      headerClip.path = headerPath; headerFill.path = headerPath; headerFill.fillColor = card.headerFill.chromeCGColor
      let paddingBox = CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: max(0, rect.height-(card.separator == nil ? 0 : 1)))
      topEdge.path = RadiusNativeBrowserCardPath.insetEdge(paddingBox, offsetY: 1, radius: headerRadius)
      bottomEdge.path = RadiusNativeBrowserCardPath.insetEdge(paddingBox, offsetY: -1, radius: headerRadius)
      topEdge.fillColor = card.topEdge.chromeCGColor; bottomEdge.fillColor = card.bottomEdge.chromeCGColor
    }
    while shadows.count > card.shadows.count { shadows.removeLast().removeFromSuperlayer() }
    while shadows.count < card.shadows.count {
      let shadow = CALayer(); shadows.append(shadow); layer.insertSublayer(shadow, below: body)
    }
    for (index, style) in card.shadows.enumerated() {
      let shadow = shadows[index]; shadow.frame = bounds; shadow.contentsScale = scale
      shadow.shadowPath = RadiusNativeBrowserCardPath.rounded(card.frame, radius: card.shadowRadius)
      shadow.shadowColor = style.color.withAlpha(1).chromeCGColor
      shadow.shadowOpacity = Float(style.color.alpha)
      shadow.shadowOffset = CGSize(width: style.offsetX, height: style.offsetY)
      shadow.shadowRadius = style.blur/2
    }
  }
}
