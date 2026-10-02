#pragma once
#import <QuartzCore/QuartzCore.h>

// Short native interaction feedback. Keep in sync with
// RadiusNativeMotionConfiguration.interactionDurationMilliseconds (80 ms).
static constexpr CFTimeInterval kRadiusInteractionDuration = 80.0 / 1000.0;

// Independently reconstructed from Dia 1.46.0's preview transition call site
// (0x1004f402c) and spring constructor (0x10057ed74). These are response and
// damping ratio, NOT a 140ms animation duration; Core Animation settles it.
static CASpringAnimation* PreviewSpring(NSString* keyPath) {
  CASpringAnimation* animation = [CASpringAnimation animationWithKeyPath:keyPath];
  const double response = 0.14;
  const double dampingRatio = 0.99;
  const double omega = 2.0 * M_PI / response;
  animation.mass = 1.0;
  animation.stiffness = omega * omega;
  animation.damping = 2.0 * dampingRatio * omega;
  animation.duration = animation.settlingDuration;
  animation.fillMode = kCAFillModeForwards;
  return animation;
}

static void AnimatePreviewValue(CALayer* layer, NSString* keyPath, id from, id to,
                                BOOL animated) {
  NSString* key = [@"radius.preview." stringByAppendingString:keyPath];
  [layer removeAnimationForKey:key];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  [layer setValue:to forKeyPath:keyPath];
  [CATransaction commit];
  if (animated) {
    CASpringAnimation* animation = PreviewSpring(keyPath);
    animation.fromValue = from;
    animation.toValue = to;
    [layer addAnimation:animation forKey:key];
  }
}

// Radius uses center-anchored layers. This is the equivalent of the reference
// container's origin translation plus sourceSize/previewSize scale, normalized
// into the destination bounds. Pointer movement never restarts this spring.
static CATransform3D PreviewTransformFromRect(CGRect source, CGSize destination) {
  if (!isfinite(source.origin.x) || !isfinite(source.origin.y) ||
      !isfinite(source.size.width) || !isfinite(source.size.height) ||
      source.size.width <= 0 || source.size.height <= 0 ||
      !isfinite(destination.width) || !isfinite(destination.height) ||
      destination.width <= 0 || destination.height <= 0) return CATransform3DIdentity;
  CATransform3D transform = CATransform3DMakeTranslation(
      CGRectGetMidX(source) - destination.width / 2,
      CGRectGetMidY(source) - destination.height / 2, 0);
  return CATransform3DScale(transform, source.size.width / destination.width,
                          source.size.height / destination.height, 1);
}
