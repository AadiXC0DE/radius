import AppKit
import QuartzCore

/// Aside-style containment, normalized to the favicon slot (16 pt in ordinary
/// rows). The loading image is 10 pt across inside a 2 pt ring, leaving 1 pt of
/// clear space. Activity periods are independent of short interaction timing.
enum RadiusNativeFaviconLoadingMotion {
  static let rotationKey = "radius.favicon.rotation"
  static let sweepKey = "radius.favicon.sweep"
  static let revealKey = "radius.favicon.reveal"
  static let rotationDuration: CFTimeInterval = 1.568
  static let sweepHalfDuration: CFTimeInterval = 2 / 3
  static let loadingScale: CGFloat = 10 / 16
  static let revealedDiameter: CGFloat = sqrt(2)

  static func maskPath(side: CGFloat, diameter: CGFloat) -> CGPath {
    // The image layer itself scales. Compensate the mask's local coordinates so
    // the final, visible diameter is still exactly `side * diameter`.
    let scale = min(diameter, 1)
    let maskSide = side * diameter / scale
    return CGPath(ellipseIn: CGRect(x: (side-maskSide)/2, y: (side-maskSide)/2,
      width: maskSide, height: maskSide), transform: nil)
  }

  static func rotation(epoch: CFTimeInterval) -> CABasicAnimation {
    let animation = CABasicAnimation(keyPath: "transform.rotation.z")
    animation.fromValue = 0
    animation.toValue = Double.pi * 2
    animation.duration = rotationDuration
    animation.beginTime = epoch
    animation.repeatCount = .infinity
    animation.timingFunction = CAMediaTimingFunction(name: .linear)
    return animation
  }

  /// Cubic-bezier(.4, 0, .2, 1), used for the expanding/contracting sweep.
  static func sweepEase(_ progress: Double) -> Double {
    var low = 0.0, high = 1.0
    for _ in 0..<20 {
      let t = (low+high)/2
      let x = 3*(1-t)*(1-t)*t*0.4 + 3*(1-t)*t*t*0.2 + t*t*t
      if x < progress { low = t } else { high = t }
    }
    let t = (low+high)/2
    return 3*(1-t)*t*t + t*t*t
  }

  static func sweepSample(_ elapsed: Double) -> (angle: Double, length: Double) {
    let phase = elapsed/sweepHalfDuration + 1
    let half = Int(floor(phase))
    var sweep = 270 * sweepEase(phase-Double(half))
    if half.isMultiple(of: 2) { sweep -= 270 }
    var start = 270 + Double(half/2)*270
    if sweep >= 0 && sweep < 5 { start -= 5-sweep; sweep = 5 }
    else if sweep < 0 && sweep > -5 { start += -5-sweep; sweep = -5 }
    return ((start+min(0,sweep)) * .pi/180, abs(sweep)/360)
  }

  private static let sweepSamples = (0...640).map {
    sweepSample(Double($0)/640 * sweepHalfDuration*8)
  }

  static func sweep(epoch: CFTimeInterval) -> CAAnimationGroup {
    // Four grow/shrink cycles end three complete revolutions later: no seam
    // when Core Animation repeats. Keyframes run entirely in the compositor.
    let angle = CAKeyframeAnimation(keyPath: "transform.rotation.z")
    angle.values = sweepSamples.map(\.angle)
    let length = CAKeyframeAnimation(keyPath: "strokeEnd")
    length.values = sweepSamples.map(\.length)
    let duration = sweepHalfDuration*8
    for animation in [angle, length] {
      animation.duration = duration
      animation.calculationMode = .linear
    }
    let group = CAAnimationGroup()
    group.animations = [angle, length]
    group.duration = duration
    group.beginTime = epoch
    group.repeatCount = .infinity
    return group
  }

  static func imageTransform(side: CGFloat, scale: CGFloat, anchor: CGPoint) -> CATransform3D {
    var transform = CATransform3DMakeScale(scale, scale, 1)
    // AppKit image layers use a top-left anchor, unlike ordinary CALayers.
    // Keep that AppKit-owned anchor and explicitly scale about the icon center.
    transform.m41 = side * (0.5-anchor.x) * (1-scale)
    transform.m42 = side * (0.5-anchor.y) * (1-scale)
    return transform
  }

  static func reveal(side: CGFloat, from: CGFloat, anchor: CGPoint = .zero) -> (transform: CAKeyframeAnimation, mask: CAKeyframeAnimation) {
    let diameters = (0...24).map { index -> CGFloat in
      let progress = CGFloat(index)/24
      let slide = 1-(1-progress)*(1-progress)
      return from + (revealedDiameter-from)*slide*slide
    }
    let transform = CAKeyframeAnimation(keyPath: "transform")
    transform.values = diameters.map {
      NSValue(caTransform3D: imageTransform(side: side, scale: min($0,1), anchor: anchor))
    }
    let mask = CAKeyframeAnimation(keyPath: "path")
    mask.values = diameters.map { maskPath(side: side, diameter: $0) }
    for animation in [transform, mask] {
      animation.duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds/1_000
      animation.calculationMode = .linear
    }
    return (transform, mask)
  }
}
