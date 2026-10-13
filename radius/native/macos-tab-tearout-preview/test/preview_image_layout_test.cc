#include "../src/preview_image_layout.h"

#include <cassert>
#include <initializer_list>
#include <limits>

int main() {
  using radius::tearout::WidthFittedImageSize;
  for (const double width : {34.0, 105.0, 210.0, 420.0}) {
    const auto size = WidthFittedImageSize(1280, 800, width);
    assert(size.width == width);
    assert(size.height == width * 0.625);
  }
  // Portrait snapshots extend below their clipping viewport, never distort.
  const auto portrait = WidthFittedImageSize(400, 1200, 210);
  assert(portrait.width == 210 && portrait.height == 630);
  const auto wide = WidthFittedImageSize(2000, 500, 210);
  assert(wide.height == 52.5);
  for (double invalid : {0.0, -1.0, std::numeric_limits<double>::infinity(),
                         std::numeric_limits<double>::quiet_NaN()}) {
    assert(WidthFittedImageSize(invalid, 800, 210).width == 0);
    assert(WidthFittedImageSize(1280, invalid, 210).width == 0);
    assert(WidthFittedImageSize(1280, 800, invalid).width == 0);
  }
  assert(WidthFittedImageSize(std::numeric_limits<double>::min(),
                             std::numeric_limits<double>::max(), 210).width == 0);
}
