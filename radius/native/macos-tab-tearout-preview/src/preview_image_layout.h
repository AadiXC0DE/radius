#pragma once

#include <cmath>

namespace radius::tearout {

struct ImageSize {
  double width;
  double height;
};

// Fit the image to the viewport's width and let the viewport clip vertically.
// Never stretch it to the viewport's aspect ratio during a tab/card transition.
inline ImageSize WidthFittedImageSize(double sourceWidth, double sourceHeight,
                                     double viewportWidth) {
  if (!std::isfinite(sourceWidth) || !std::isfinite(sourceHeight) ||
      !std::isfinite(viewportWidth) || sourceWidth <= 0 || sourceHeight <= 0 ||
      viewportWidth <= 0) {
    return {0, 0};
  }
  const double height = sourceHeight * (viewportWidth / sourceWidth);
  if (!std::isfinite(height)) return {0, 0};
  return {viewportWidth, height};
}

}  // namespace radius::tearout
