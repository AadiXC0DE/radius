#include "../src/preview_path_geometry.h"
#include <cassert>
#include <cstdio>
#include <limits>

int main() {
  using namespace radius::tearout;
  size_t checked = 0;
  for (double width : {0., 0.01, 0.5, 1., 3.99, 4., 7.99, 8., 34., 45., 49., 50., 210., 300.}) {
    for (double height : {0., 0.01, 1., 3., 4., 8., 14., 34., 125.}) {
      for (double requested : {0., 2., 4., 6., 13., 17.}) {
        const CGRect rect = CGRectMake(-12.5, 8.25, width, height);
        CGPathRef path = CreatePreviewRoundedRect(rect, requested);
        CGMutablePathRef added = CGPathCreateMutable();
        AddPreviewRoundedRect(added, rect, requested);
        assert(CGPathEqualToPath(path, added));
        if (width == 0 || height == 0) {
          assert(CGPathIsEmpty(path));
        } else {
          assert(!CGPathIsEmpty(path));
          const CGFloat radius = PreviewCornerRadius(rect, requested);
          assert(radius >= 0 && radius * 2 <= width && radius * 2 <= height);
          CGPathRef expected = CGPathCreateWithRoundedRect(rect, radius, radius, nullptr);
          assert(CGPathEqualToPath(path, expected));
          CGPathRelease(expected);
          if (width >= requested * 2 && height >= requested * 2) assert(radius == requested);
        }
        CGPathRelease(path);
        CGPathRelease(added);
        ++checked;
      }
    }
  }
  const double nan = std::numeric_limits<double>::quiet_NaN();
  const double inf = std::numeric_limits<double>::infinity();
  for (CGRect rect : {CGRectZero, CGRectNull, CGRectInfinite, CGRectMake(0, 0, -1, 30),
      CGRectMake(0, 0, 30, -1), CGRectMake(nan, 0, 30, 30), CGRectMake(0, 0, inf, 30)}) {
    CGPathRef path = CreatePreviewRoundedRect(rect, 4);
    assert(CGPathIsEmpty(path));
    CGPathRelease(path);
  }
  for (double radius : {-1., nan, inf}) {
    const CGRect rect = CGRectMake(0, 0, 34, 34);
    assert(PreviewCornerRadius(rect, radius) == 0);
    CGPathRef path = CreatePreviewRoundedRect(rect, radius);
    assert(!CGPathIsEmpty(path));
    CGPathRelease(path);
  }
  assert(CGRectEqualToRect(InsetPreviewRect(CGRectMake(0, 0, 10, 20), 64), CGRectMake(5, 10, 0, 0)));
  assert(CGRectEqualToRect(InsetPreviewRect(CGRectMake(0, 0, 300, 250), 64), CGRectMake(64, 64, 172, 122)));
  printf("PASS: %zu rounded-path cases, invalid geometry and inset checks\n", checked);
}
