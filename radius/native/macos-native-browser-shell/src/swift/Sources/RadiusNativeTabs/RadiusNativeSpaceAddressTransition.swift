import AppKit
import QuartzCore

/// Only the structure of the address bar decides whether it travels. A new
/// URL, hover, theme or button enabled state can all reuse the fixed bar.
@MainActor
struct RadiusNativeSpaceAddressPart {
  let view: NSView
  let controls: [String]

  func matches(_ other: Self, in left: NSView, and right: NSView) -> Bool {
    controls == other.controls &&
      view.convert(view.bounds, to: left) == other.view.convert(other.view.bounds, to: right)
  }
}

/// Picture the two small bars once. Their live controls stay in the original
/// shells so switch acknowledgement can transfer input and focus normally.
@MainActor
final class RadiusNativeSpaceAddressTransition {
  private let clip = NSView()
  private let track = CALayer()
  private var originals: [(NSView, CGFloat)] = []
  private var leftPage: NSView?
  private var rightPage: NSView?
  private var leftSlot: CGFloat = 0
  var movingLayer: CALayer? { clip.superview == nil ? nil : track }

  func prepare(left: RadiusNativeSpacePageView, leftHome: NSView, slot: CGFloat,
    right: RadiusNativeSpacePageView, rightHome: NSView, in canvas: NSView, width: CGFloat) {
    if leftPage === left, rightPage === right, leftSlot == slot { return }
    reset()
    leftPage = left; rightPage = right; leftSlot = slot
    guard let lhs = left.addressBarParts?(), let rhs = right.addressBarParts?(),
      lhs.count != rhs.count || !zip(lhs, rhs).allSatisfy({ $0.matches($1, in: leftHome, and: rightHome) })
    else { return }

    let pairs = [(lhs, leftHome, CGFloat.zero), (rhs, rightHome, width)]
    let band = pairs.flatMap { parts, home, _ in parts.map { $0.view.convert($0.view.bounds, to: home) } }
      .reduce(CGRect.null) { $0.union($1) }
    guard !band.isNull, band.height > 0 else { return }
    let viewport = CGRect(x: 0, y: band.minY, width: width, height: band.height)
    clip.frame = leftHome.convert(viewport, to: canvas)
    clip.wantsLayer = true
    clip.layer?.masksToBounds = true
    clip.layer?.zPosition = 2_002
    clip.identifier = .init("radius.space.address-transition")
    clip.setAccessibilityHidden(true)
    track.removeFromSuperlayer()
    track.frame = clip.bounds
    clip.layer?.addSublayer(track)
    for (parts, home, offset) in pairs {
      for part in parts {
        let view = part.view
        guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { reset(); return }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        guard let image = bitmap.cgImage else { reset(); return }
        let frame = view.convert(view.bounds, to: home)
        let picture = CALayer()
        picture.frame = CGRect(x: offset + frame.minX, y: band.maxY - frame.maxY,
          width: frame.width, height: frame.height)
        picture.contents = image
        track.addSublayer(picture)
        originals.append((view, view.alphaValue))
      }
    }
    canvas.addSubview(clip, positioned: .above, relativeTo: nil)
    for (view, _) in originals { view.alphaValue = 0 }
  }

  func translation(at position: CGFloat, width: CGFloat) -> CGFloat { (leftSlot - position) * width }

  func present(at position: CGFloat, width: CGFloat) {
    guard movingLayer != nil else { return }
    track.sublayerTransform = CATransform3DMakeTranslation(translation(at: position, width: width), 0, 0)
  }

  func reset() {
    for (view, opacity) in originals { view.alphaValue = opacity }
    originals.removeAll()
    leftPage = nil; rightPage = nil
    track.removeAllAnimations()
    track.sublayers = nil
    clip.removeFromSuperview()
  }
}
