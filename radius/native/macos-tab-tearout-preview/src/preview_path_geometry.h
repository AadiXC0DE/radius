#pragma once

#include <CoreGraphics/CoreGraphics.h>
#include <algorithm>
#include <cmath>

namespace radius::tearout {

inline bool HasDrawablePreviewRect(CGRect rect) {
  return !CGRectIsNull(rect) && !CGRectIsInfinite(rect) &&
      std::isfinite(rect.origin.x) && std::isfinite(rect.origin.y) &&
      std::isfinite(rect.size.width) && std::isfinite(rect.size.height) &&
      std::isfinite(rect.origin.x + rect.size.width) &&
      std::isfinite(rect.origin.y + rect.size.height) &&
      rect.size.width > 0 && rect.size.height > 0;
}

inline CGFloat PreviewCornerRadius(CGRect rect, CGFloat requestedRadius) {
  if (!HasDrawablePreviewRect(rect) || !std::isfinite(requestedRadius)) return 0;
  return std::max(CGFloat(0), std::min(requestedRadius,
      std::min(rect.size.width, rect.size.height) / 2));
}

// AppKit can lay out an intermediate panel size during a lift/return. In
// particular the sidebar gutter can consume the whole image viewport. Quartz
// asserts (and aborts the process) rather than clamping an oversized radius.
// Empty/invalid geometry paints nothing; ordinary paths remain identical.
inline void AddPreviewRoundedRect(CGMutablePathRef path, CGRect rect,
                                  CGFloat requestedRadius) {
  if (!path || !HasDrawablePreviewRect(rect)) return;
  const CGFloat radius = PreviewCornerRadius(rect, requestedRadius);
  CGPathAddRoundedRect(path, nullptr, rect, radius, radius);
}

// Create rule: the caller releases this path, including an empty result.
inline CGPathRef CreatePreviewRoundedRect(CGRect rect, CGFloat requestedRadius) {
  if (!HasDrawablePreviewRect(rect)) return CGPathCreateMutable();
  const CGFloat radius = PreviewCornerRadius(rect, requestedRadius);
  return CGPathCreateWithRoundedRect(rect, radius, radius, nullptr);
}

// Unlike CGRectInset, don't invert a frame when a temporary size is smaller
// than its chrome padding. Keep layer frames finite and nonnegative as well.
inline CGRect InsetPreviewRect(CGRect rect, CGFloat inset) {
  if (!HasDrawablePreviewRect(rect) || !std::isfinite(inset) || inset < 0) return CGRectZero;
  return CGRectMake(rect.origin.x + std::min(inset, rect.size.width / 2),
      rect.origin.y + std::min(inset, rect.size.height / 2),
      std::max(CGFloat(0), rect.size.width - inset * 2),
      std::max(CGFloat(0), rect.size.height - inset * 2));
}

}  // namespace radius::tearout
